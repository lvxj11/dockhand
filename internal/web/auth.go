package web

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"log"
	"net/http"
	"net/netip"
	"strconv"
	"strings"
	"sync"
	"time"

	"dockhand/internal/auth"
	"dockhand/internal/config"
)

const (
	sessionCookieName = "dockhand_session"
	sessionTTL        = 30 * 24 * time.Hour
	gatewayAdminHdr   = "X-Trim-Isadmin"
)

type authOptions struct {
	Gateway      bool
	Username     string
	Password     string
	PasswordHash string
	BasePath     string
	ConfigPath   string
	AllowedIPs   []string
}

type authState struct {
	gateway bool

	mu           sync.RWMutex
	username     string
	password     string
	passwordHash string
	initialized  bool

	basePath   string
	configPath string
	secret     []byte
	limiter    *loginLimiter
	allowedIPs []netip.Prefix
	verifySem  chan struct{}
}

func newAuthState(opts authOptions) (*authState, error) {
	st := &authState{
		gateway:      opts.Gateway,
		username:     opts.Username,
		password:     opts.Password,
		passwordHash: opts.PasswordHash,
		basePath:     opts.BasePath,
		configPath:   opts.ConfigPath,
	}
	if st.gateway {
		return st, nil
	}
	if st.username == "" {
		st.username = "admin"
	}
	if st.passwordHash != "" {
		if err := auth.ValidateHash(st.passwordHash); err != nil {
			return nil, err
		}
		st.initialized = true
	} else if st.password != "" {
		st.initialized = true
	}
	allowedIPs, err := parseAllowedIPs(opts.AllowedIPs)
	if err != nil {
		return nil, err
	}
	st.allowedIPs = allowedIPs
	st.secret = make([]byte, 32)
	if _, err := rand.Read(st.secret); err != nil {
		return nil, err
	}
	st.limiter = newLoginLimiter()
	st.verifySem = make(chan struct{}, verifyConcurrency)
	return st, nil
}

func parseAllowedIPs(items []string) ([]netip.Prefix, error) {
	if len(items) == 0 {
		return nil, nil
	}
	prefixes := make([]netip.Prefix, 0, len(items))
	for _, raw := range items {
		item := strings.TrimSpace(raw)
		if item == "" {
			continue
		}
		if p, err := netip.ParsePrefix(item); err == nil {
			prefixes = append(prefixes, p.Masked())
			continue
		}
		addr, err := netip.ParseAddr(item)
		if err != nil {
			return nil, fmt.Errorf("allowed_ips 条目无效: %q", raw)
		}
		prefixes = append(prefixes, netip.PrefixFrom(addr, addr.BitLen()))
	}
	return prefixes, nil
}

func (a *authState) ipAllowed(r *http.Request) bool {
	if len(a.allowedIPs) == 0 {
		return true
	}
	addr, err := netip.ParseAddr(clientIP(r))
	if err != nil {
		return false
	}
	addr = addr.Unmap()
	for _, p := range a.allowedIPs {
		if p.Contains(addr) {
			return true
		}
	}
	return false
}

type authStatusResponse struct {
	Gateway       bool   `json:"gateway"`
	AuthEnabled   bool   `json:"authEnabled"`
	Authenticated bool   `json:"authenticated"`
	SetupRequired bool   `json:"setupRequired"`
	Username      string `json:"username,omitempty"`
}

func (s *Server) registerAuth(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/auth/status", s.handleAuthStatus)
	mux.HandleFunc("POST /api/auth/login", s.handleAuthLogin)
	mux.HandleFunc("POST /api/auth/logout", s.handleAuthLogout)
	mux.HandleFunc("POST /api/auth/setup", s.handleAuthSetup)
}

func (s *Server) authMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if s.auth.gateway {
			if !strings.EqualFold(strings.TrimSpace(r.Header.Get(gatewayAdminHdr)), "true") {
				if strings.HasPrefix(r.URL.Path, "/api/") {
					writeError(w, http.StatusForbidden, "需要飞牛管理员权限")
				} else {
					http.Error(w, "需要飞牛管理员权限", http.StatusForbidden)
				}
				return
			}
			next.ServeHTTP(w, r)
			return
		}
		if !s.auth.ipAllowed(r) {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				writeError(w, http.StatusForbidden, "当前 IP 不允许访问")
			} else {
				http.Error(w, "当前 IP 不允许访问", http.StatusForbidden)
			}
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") && !publicAuthPath(r.URL.Path) {
			if !s.auth.isInitialized() {
				writeError(w, http.StatusForbidden, "面板尚未初始化")
				return
			}
			if !s.auth.validSession(r) {
				writeError(w, http.StatusUnauthorized, "未登录")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func publicAuthPath(p string) bool {
	switch p {
	case "/api/auth/status", "/api/auth/login", "/api/auth/logout", "/api/auth/setup":
		return true
	}
	return false
}

func (s *Server) authStatus(r *http.Request) authStatusResponse {
	if s.auth.gateway {
		return authStatusResponse{
			Gateway:       true,
			AuthEnabled:   false,
			Authenticated: true,
			SetupRequired: false,
			Username:      r.Header.Get("X-Trim-Username"),
		}
	}
	s.auth.mu.RLock()
	initialized := s.auth.initialized
	username := s.auth.username
	s.auth.mu.RUnlock()
	if !initialized {
		return authStatusResponse{
			Gateway:       false,
			AuthEnabled:   true,
			Authenticated: false,
			SetupRequired: true,
		}
	}
	ok := s.auth.validSession(r)
	resp := authStatusResponse{
		Gateway:       false,
		AuthEnabled:   true,
		Authenticated: ok,
		SetupRequired: false,
	}
	if ok {
		resp.Username = username
	}
	return resp
}

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.authStatus(r))
}

type loginRequest struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

func (s *Server) handleAuthSetup(w http.ResponseWriter, r *http.Request) {
	if s.auth.gateway {
		writeError(w, http.StatusForbidden, "网关模式无需初始化")
		return
	}
	var req loginRequest
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	username := strings.TrimSpace(req.Username)
	if username == "" {
		writeError(w, http.StatusBadRequest, "用户名不能为空")
		return
	}
	if req.Password == "" {
		writeError(w, http.StatusBadRequest, "密码不能为空")
		return
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "生成密码哈希失败")
		return
	}
	s.auth.mu.Lock()
	if s.auth.initialized {
		s.auth.mu.Unlock()
		writeError(w, http.StatusConflict, "面板已初始化")
		return
	}
	if s.auth.configPath == "" {
		s.auth.mu.Unlock()
		writeError(w, http.StatusInternalServerError, "未指定配置文件路径")
		return
	}
	if err := config.SaveAuth(s.auth.configPath, username, hash); err != nil {
		s.auth.mu.Unlock()
		writeError(w, http.StatusInternalServerError, "写入配置失败: "+err.Error())
		return
	}
	s.auth.username = username
	s.auth.password = ""
	s.auth.passwordHash = hash
	s.auth.initialized = true
	s.auth.mu.Unlock()
	log.Printf("auth: initialized user %q from %s", username, clientIP(r))

	s.auth.setSessionCookie(w, r)
	writeJSON(w, http.StatusOK, authStatusResponse{
		Gateway:       false,
		AuthEnabled:   true,
		Authenticated: true,
		SetupRequired: false,
		Username:      username,
	})
}

func (s *Server) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	if s.auth.gateway {
		writeJSON(w, http.StatusOK, s.authStatus(r))
		return
	}
	if !s.auth.isInitialized() {
		writeError(w, http.StatusForbidden, "面板尚未初始化，请先设置用户名和密码")
		return
	}
	ip := clientIP(r)
	if ok, wait := s.auth.limiter.allow(ip); !ok {
		secs := int(wait.Seconds())
		if secs < 1 {
			secs = 1
		}
		w.Header().Set("Retry-After", strconv.Itoa(secs))
		msg := "登录尝试过于频繁，请稍后再试"
		if wait >= time.Minute {
			msg = fmt.Sprintf("登录失败次数过多，请约 %d 分钟后再试", (secs+59)/60)
		}
		writeError(w, http.StatusTooManyRequests, msg)
		return
	}
	var req loginRequest
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	s.auth.mu.RLock()
	username := s.auth.username
	password := s.auth.password
	passwordHash := s.auth.passwordHash
	s.auth.mu.RUnlock()

	if !s.auth.acquireVerify(r.Context()) {
		writeError(w, http.StatusTooManyRequests, "登录请求过多，请稍后再试")
		return
	}
	userOK := auth.VerifyPlain(username, req.Username)
	var passOK bool
	if passwordHash != "" {
		passOK = auth.VerifyPassword(passwordHash, req.Password)
	} else {
		passOK = auth.VerifyPlain(password, req.Password)
	}
	<-s.auth.verifySem
	if !userOK || !passOK {
		banned, banDuration, globalBlocked := s.auth.limiter.fail(ip)
		log.Printf("auth: login failed ip=%s username=%q", ip, req.Username)
		if banned {
			log.Printf("auth: banned ip %s for %s after %d failures", ip, banDuration, loginMaxFailures)
		}
		if globalBlocked {
			log.Printf("auth: global login cooldown %s triggered after %d failures in %s", globalCooldown, globalMaxFailures, globalFailureWindow)
		}
		time.Sleep(300 * time.Millisecond)
		writeError(w, http.StatusUnauthorized, "用户名或密码错误")
		return
	}
	s.auth.limiter.success(ip)
	s.auth.setSessionCookie(w, r)
	writeJSON(w, http.StatusOK, authStatusResponse{
		Gateway:       false,
		AuthEnabled:   true,
		Authenticated: true,
		SetupRequired: false,
		Username:      username,
	})
}

func (s *Server) handleAuthLogout(w http.ResponseWriter, r *http.Request) {
	if !s.auth.gateway {
		s.auth.clearSessionCookie(w, r)
	}
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

func (a *authState) acquireVerify(ctx context.Context) bool {
	select {
	case a.verifySem <- struct{}{}:
		return true
	case <-ctx.Done():
		return false
	case <-time.After(verifyWait):
		return false
	}
}

func (a *authState) isInitialized() bool {
	if a.gateway {
		return true
	}
	a.mu.RLock()
	defer a.mu.RUnlock()
	return a.initialized
}

func (a *authState) validSession(r *http.Request) bool {
	c, err := r.Cookie(sessionCookieName)
	if err != nil || c.Value == "" {
		return false
	}
	parts := strings.SplitN(c.Value, ".", 2)
	if len(parts) != 2 {
		return false
	}
	exp, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || time.Now().Unix() >= exp {
		return false
	}
	want := a.sign(parts[0])
	return hmac.Equal([]byte(parts[1]), []byte(want))
}

func (a *authState) sign(exp string) string {
	mac := hmac.New(sha256.New, a.secret)
	mac.Write([]byte("v1." + exp))
	return hex.EncodeToString(mac.Sum(nil))
}

func (a *authState) cookiePath() string {
	if a.basePath != "" {
		return a.basePath
	}
	return "/"
}

func (a *authState) setSessionCookie(w http.ResponseWriter, r *http.Request) {
	exp := time.Now().Add(sessionTTL).Unix()
	value := fmt.Sprintf("%d.%s", exp, a.sign(strconv.FormatInt(exp, 10)))
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    value,
		Path:     a.cookiePath(),
		MaxAge:   int(sessionTTL.Seconds()),
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   r.TLS != nil,
	})
}

func (a *authState) clearSessionCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookieName,
		Value:    "",
		Path:     a.cookiePath(),
		MaxAge:   -1,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   r.TLS != nil,
	})
}
