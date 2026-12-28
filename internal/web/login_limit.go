package web

import (
	"net"
	"net/http"
	"sync"
	"time"
)

const (
	loginMaxFailures   = 3
	loginRateWindow    = time.Minute
	loginMaxPerWindow  = 10
	loginFailureWindow = 15 * time.Minute
	loginBanResetAfter = 24 * time.Hour

	globalFailureWindow = 5 * time.Minute
	globalMaxFailures   = 10
	globalCooldown      = 5 * time.Minute

	verifyConcurrency = 2
	verifyWait        = 2 * time.Second
)

var loginBanDurations = []time.Duration{
	5 * time.Minute,
	15 * time.Minute,
	30 * time.Minute,
	time.Hour,
}

type loginIPState struct {
	attempts    []time.Time
	failures    int
	lastFailure time.Time
	bannedUntil time.Time
	banCount    int
	lastBan     time.Time
}

type loginLimiter struct {
	mu                 sync.Mutex
	state              map[string]*loginIPState
	globalFailures     []time.Time
	globalBlockedUntil time.Time
	now                func() time.Time
}

func newLoginLimiter() *loginLimiter {
	return &loginLimiter{state: make(map[string]*loginIPState), now: time.Now}
}

func clientIP(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err == nil {
		return host
	}
	return r.RemoteAddr
}

func (l *loginLimiter) pruneLocked(now time.Time) {
	if len(l.state) < 1024 {
		return
	}
	for ip, st := range l.state {
		if st.bannedUntil.Before(now) && len(st.attempts) == 0 && st.failures == 0 {
			delete(l.state, ip)
		}
	}
}

// allow reports whether a login attempt from ip may proceed. When false, wait
// is the suggested retry delay. It records the attempt timestamp when allowed.
func (l *loginLimiter) allow(ip string) (bool, time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if now.Before(l.globalBlockedUntil) {
		return false, l.globalBlockedUntil.Sub(now)
	}
	if !l.globalBlockedUntil.IsZero() {
		l.globalBlockedUntil = time.Time{}
		l.globalFailures = nil
	}
	l.pruneLocked(now)
	st := l.state[ip]
	if st == nil {
		st = &loginIPState{}
		l.state[ip] = st
	}
	if now.Before(st.bannedUntil) {
		return false, st.bannedUntil.Sub(now)
	}
	if !st.bannedUntil.IsZero() {
		// Ban expired: start fresh.
		st.bannedUntil = time.Time{}
		st.failures = 0
		st.attempts = nil
	}
	cutoff := now.Add(-loginRateWindow)
	kept := st.attempts[:0]
	for _, t := range st.attempts {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	st.attempts = kept
	if len(st.attempts) >= loginMaxPerWindow {
		return false, st.attempts[0].Add(loginRateWindow).Sub(now)
	}
	st.attempts = append(st.attempts, now)
	return true, 0
}

// fail records a failed login, bans the IP after repeated failures (with
// escalating durations), and triggers a global cooldown after failures across
// many IPs.
func (l *loginLimiter) fail(ip string) (banned bool, banDuration time.Duration, globalBlocked bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	st := l.state[ip]
	if st == nil {
		st = &loginIPState{}
		l.state[ip] = st
	}
	if !st.lastFailure.IsZero() && now.Sub(st.lastFailure) > loginFailureWindow {
		st.failures = 0
	}
	st.failures++
	st.lastFailure = now
	if st.failures >= loginMaxFailures {
		if !st.lastBan.IsZero() && now.Sub(st.lastBan) > loginBanResetAfter {
			st.banCount = 0
		}
		level := st.banCount
		if level >= len(loginBanDurations) {
			level = len(loginBanDurations) - 1
		}
		banDuration = loginBanDurations[level]
		st.banCount++
		st.lastBan = now
		st.bannedUntil = now.Add(banDuration)
		st.failures = 0
		st.attempts = nil
		banned = true
	}

	cutoff := now.Add(-globalFailureWindow)
	kept := l.globalFailures[:0]
	for _, t := range l.globalFailures {
		if t.After(cutoff) {
			kept = append(kept, t)
		}
	}
	l.globalFailures = append(kept, now)
	if len(l.globalFailures) >= globalMaxFailures {
		l.globalBlockedUntil = now.Add(globalCooldown)
		l.globalFailures = nil
		globalBlocked = true
	}
	return banned, banDuration, globalBlocked
}

// success clears failure tracking for ip and the global failure window.
func (l *loginLimiter) success(ip string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.state, ip)
	l.globalFailures = nil
}
