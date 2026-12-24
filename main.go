package main

import (
	"embed"
	"errors"
	"flag"
	"io/fs"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"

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
		configPath = flag.String("config", defaultConfig, "TOML config file path (ignored if missing)")
		listen     = flag.String("listen", "", "address to listen on (overrides config, default 127.0.0.1:8080)")
		stacksDir  = flag.String("stacks-dir", "", "directory holding compose stacks (overrides config, default stacks)")
	)
	flag.Parse()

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
	listenAddr, err := config.ResolveListen(cfg.Listen)
	if err != nil {
		log.Fatalf("resolve listen: %v", err)
	}
	if listenAddr != cfg.Listen {
		log.Printf("listen %s resolved to %s", cfg.Listen, listenAddr)
	}

	static, err := fs.Sub(distFS, "web/dist")
	if err != nil {
		log.Fatalf("embedded dist: %v", err)
	}

	dk := docker.New()
	stackSvc := &stacks.Service{Docker: dk, Dir: cfg.StacksDir}
	srv := &http.Server{
		Addr:              listenAddr,
		Handler:           web.New(dk, static, stackSvc).Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	if found {
		log.Printf("loaded config %s", *configPath)
	}
	log.Printf("dockhand listening on http://%s (stacks dir: %s)", listenAddr, cfg.StacksDir)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Printf("server error: %v", err)
		os.Exit(1)
	}
}
