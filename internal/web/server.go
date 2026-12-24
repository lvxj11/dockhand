// Package web serves the JSON API, the SSE streams and the embedded SPA.
package web

import (
	"errors"
	"io/fs"
	"net/http"
	"path"
	"strings"

	"dockhand/internal/docker"
	"dockhand/internal/stacks"
	"dockhand/internal/store"
)

type Server struct {
	docker *docker.Client
	store  *store.Store
	static fs.FS // built SPA (web/dist), may be nil
	stacks *stacks.Service
}

func New(d *docker.Client, s *store.Store, static fs.FS, st *stacks.Service) *Server {
	return &Server{docker: d, store: s, static: static, stacks: st}
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	s.registerSystem(mux)
	s.registerContainers(mux)
	s.registerImages(mux)
	s.registerStacks(mux)
	s.registerNetworks(mux)
	s.registerVolumes(mux)
	s.registerEvents(mux)
	if s.static != nil {
		mux.Handle("/", s.spaHandler())
	}
	return mux
}

// spaHandler serves files from the embedded build and falls back to index.html
// for client-side routes.
func (s *Server) spaHandler() http.Handler {
	fileServer := http.FileServerFS(s.static)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if p == "" || p == "." {
			p = "index.html"
		}
		f, err := s.static.Open(p)
		if err == nil {
			_ = f.Close()
			fileServer.ServeHTTP(w, r)
			return
		}
		if !errors.Is(err, fs.ErrNotExist) {
			http.Error(w, "internal error", http.StatusInternalServerError)
			return
		}
		// Unknown path without an extension: SPA route.
		if !strings.Contains(path.Base(p), ".") {
			http.ServeFileFS(w, r, s.static, "index.html")
			return
		}
		http.NotFound(w, r)
	})
}
