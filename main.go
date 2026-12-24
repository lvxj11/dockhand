package main

import (
	"embed"
	"errors"
	"flag"
	"io/fs"
	"log"
	"net/http"
	"os"
	"time"

	"dockhand/internal/docker"
	"dockhand/internal/stacks"
	"dockhand/internal/store"
	"dockhand/internal/web"
)

//go:embed all:web/dist
var distFS embed.FS

func main() {
	var (
		listen    = flag.String("listen", "127.0.0.1:8080", "address to listen on")
		dbPath    = flag.String("db", "dockhand.db", "sqlite database path")
		stacksDir = flag.String("stacks-dir", "stacks", "directory holding compose stacks (<dir>/<name>/compose.yaml)")
	)
	flag.Parse()

	st, err := store.Open(*dbPath)
	if err != nil {
		log.Fatalf("open store: %v", err)
	}
	defer st.Close()

	static, err := fs.Sub(distFS, "web/dist")
	if err != nil {
		log.Fatalf("embedded dist: %v", err)
	}

	dk := docker.New()
	stackSvc := &stacks.Service{Docker: dk, Dir: *stacksDir}
	srv := &http.Server{
		Addr:              *listen,
		Handler:           web.New(dk, st, static, stackSvc).Handler(),
		ReadHeaderTimeout: 10 * time.Second,
	}
	log.Printf("dockhand listening on http://%s (stacks dir: %s)", *listen, *stacksDir)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Printf("server error: %v", err)
		os.Exit(1)
	}
}
