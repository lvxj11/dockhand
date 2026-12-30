package main

import (
	"bufio"
	"embed"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"dockhand/internal/auth"
	"dockhand/internal/config"
	"dockhand/internal/docker"
	"dockhand/internal/stacks"
	"dockhand/internal/web"
)

//go:embed all:web/dist
var distFS embed.FS

func main() {
	defaultConfig := "config.toml"
	if exe, err := os.Executable(); err == nil {
		defaultConfig = filepath.Join(filepath.Dir(exe), "config.toml")
	}

	var (
		configPath   = flag.String("config", defaultConfig, "TOML config file path (ignored if missing)")
		listen       = flag.String("listen", "", "address to listen on, or unix:/path for a Unix socket (overrides config, default 0.0.0.0:8080)")
		stacksDir    = flag.String("stacks-dir", "", "directory holding compose stacks (overrides config, default stacks)")
		gateway      = flag.Bool("gateway", false, "fnOS unified gateway mode: listen on unix socket, trust X-Trim-Isadmin, serve under /app/io-github-lvxj11-dockhand")
		hashPassword = flag.Bool("hash-password", false, "read a password from stdin and print its auth_password_hash")
		allowedIPs   = flag.String("allowed-ips", "", "comma-separated IP/CIDR allowlist for standalone mode (overrides config, empty allows all)")
	)
	flag.Parse()

	if *hashPassword {
		runHashPassword()
		return
	}

	cfg := config.Default()
	found, err := config.Load(*configPath, &cfg)
	if err != nil {
		log.Fatalf("load config: %v", err)
	}
	configSet := false
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "config" {
			configSet = true
		}
	})
	if configSet && !found {
		log.Fatalf("config file not found: %s", *configPath)
	}
	if *listen != "" {
		cfg.Listen = *listen
	}
	if *stacksDir != "" {
		cfg.StacksDir = *stacksDir
	}
	if *allowedIPs != "" {
		cfg.AllowedIPs = nil
		for _, item := range strings.Split(*allowedIPs, ",") {
			if item = strings.TrimSpace(item); item != "" {
				cfg.AllowedIPs = append(cfg.AllowedIPs, item)
			}
		}
	}
	listenAddr, err := config.ResolveListen(cfg.Listen)
	if err != nil {
		log.Fatalf("resolve listen: %v", err)
	}
	if listenAddr != cfg.Listen {
		log.Printf("listen %s resolved to %s", cfg.Listen, listenAddr)
	}
	isUnix := strings.HasPrefix(listenAddr, "unix:")
	if *gateway && !isUnix {
		log.Fatalf("gateway mode requires a Unix socket listen address (use -listen unix:/path/to/app.sock)")
	}
	basePath := ""
	if *gateway {
		basePath = "/app/io-github-lvxj11-dockhand"
	}

	static, err := fs.Sub(distFS, "web/dist")
	if err != nil {
		log.Fatalf("embedded dist: %v", err)
	}

	dk := docker.New()
	stackSvc := &stacks.Service{Docker: dk, Dir: cfg.StacksDir}
	srv := &http.Server{
		Addr:              listenAddr,
		Handler:           nil,
		ReadHeaderTimeout: 10 * time.Second,
	}
	webSrv, err := web.New(dk, static, stackSvc, web.Options{
		BasePath:         basePath,
		Gateway:          *gateway,
		AuthUser:         cfg.AuthUser,
		AuthPassword:     cfg.AuthPassword,
		AuthPasswordHash: cfg.AuthPasswordHash,
		ConfigPath:       *configPath,
		AllowedIPs:       cfg.AllowedIPs,
	})
	if err != nil {
		log.Fatalf("auth config: %v", err)
	}
	srv.Handler = webSrv.Handler()
	if found {
		log.Printf("loaded config %s", *configPath)
	}
	if *gateway {
		log.Printf("fnOS gateway mode: base path %s, admin-only via %s", basePath, "X-Trim-Isadmin")
	} else if cfg.AuthPasswordHash == "" && cfg.AuthPassword == "" {
		log.Printf("warning: authentication is not initialized; open the web UI to set username and password")
	}
	if isUnix {
		sockPath := strings.TrimPrefix(listenAddr, "unix:")
		ln, err := listenUnix(sockPath)
		if err != nil {
			log.Fatalf("listen unix %s: %v", sockPath, err)
		}
		defer ln.Close()
		log.Printf("dockhand listening on unix:%s (stacks dir: %s)", sockPath, cfg.StacksDir)
		if err := srv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("server error: %v", err)
			os.Exit(1)
		}
		return
	}
	log.Printf("dockhand listening on http://%s (stacks dir: %s)", listenAddr, cfg.StacksDir)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Printf("server error: %v", err)
		os.Exit(1)
	}
}

func runHashPassword() {
	fmt.Fprint(os.Stderr, "Password: ")
	line, err := bufio.NewReader(os.Stdin).ReadString('\n')
	if err != nil && len(line) == 0 {
		log.Fatalf("read password: %v", err)
	}
	pw := strings.TrimRight(line, "\r\n")
	if pw == "" {
		log.Fatal("password cannot be empty")
	}
	hash, err := auth.HashPassword(pw)
	if err != nil {
		log.Fatalf("hash password: %v", err)
	}
	fmt.Println(hash)
}

func listenUnix(sockPath string) (net.Listener, error) {
	if fi, err := os.Lstat(sockPath); err == nil {
		if fi.Mode()&os.ModeSocket == 0 {
			return nil, fmt.Errorf("%s exists and is not a socket", sockPath)
		}
		if err := os.Remove(sockPath); err != nil {
			return nil, err
		}
	} else if !os.IsNotExist(err) {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(sockPath), 0o755); err != nil {
		return nil, err
	}
	ln, err := net.Listen("unix", sockPath)
	if err != nil {
		return nil, err
	}
	if err := os.Chmod(sockPath, 0o666); err != nil {
		ln.Close()
		return nil, err
	}
	return ln, nil
}
