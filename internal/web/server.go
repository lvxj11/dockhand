// Package web serves the JSON API, the SSE streams and the embedded SPA.
package web

import (
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"path"
	"strings"

	"dockhand/internal/docker"
	"dockhand/internal/stacks"
)

type Server struct {
	docker   *docker.Client
	static   fs.FS // built SPA (web/dist), may be nil
	stacks   *stacks.Service
	basePath string
	auth     *authState
}

type Options struct {
	BasePath         string
	Gateway          bool
	AuthUser         string
	AuthPassword     string
	AuthPasswordHash string
	ConfigPath       string
	AllowedIPs       []string
}

func New(d *docker.Client, static fs.FS, st *stacks.Service, opts Options) (*Server, error) {
	a, err := newAuthState(authOptions{
		Gateway:      opts.Gateway,
		Username:     opts.AuthUser,
		Password:     opts.AuthPassword,
		PasswordHash: opts.AuthPasswordHash,
		BasePath:     opts.BasePath,
		ConfigPath:   opts.ConfigPath,
		AllowedIPs:   opts.AllowedIPs,
	})
	if err != nil {
		return nil, err
	}
	return &Server{docker: d, static: static, stacks: st, basePath: opts.BasePath, auth: a}, nil
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	s.registerSystem(mux)
	s.registerContainers(mux)
	s.registerImages(mux)
	s.registerStacks(mux)
	s.registerFS(mux)
	s.registerNetworks(mux)
	s.registerVolumes(mux)
	s.registerEvents(mux)
	s.registerAuth(mux)
	if s.static != nil {
		mux.Handle("/", s.spaHandler())
	}
	var h http.Handler = mux
	h = s.authMiddleware(h)
	if s.basePath != "" {
		h = s.basePathMiddleware(h)
	}
	return h
}

// basePathMiddleware strips the gateway prefix (e.g. /app/io-github-lvxj11-dockhand) before
// routing requests to the root-mounted API and SPA handlers.
func (s *Server) basePathMiddleware(next http.Handler) http.Handler {
	prefix := s.basePath
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == prefix {
			target := prefix + "/"
			if r.URL.RawQuery != "" {
				target += "?" + r.URL.RawQuery
			}
			http.Redirect(w, r, target, http.StatusPermanentRedirect)
			return
		}
		if !strings.HasPrefix(r.URL.Path, prefix+"/") {
			http.NotFound(w, r)
			return
		}
		r2 := r.Clone(r.Context())
		r2.URL.Path = strings.TrimPrefix(r.URL.Path, prefix)
		if r2.URL.RawPath != "" {
			r2.URL.RawPath = strings.TrimPrefix(r2.URL.RawPath, prefix)
		}
		next.ServeHTTP(w, r2)
	})
}

// spaHandler serves files from the embedded build and falls back to index.html
// for client-side routes.
func (s *Server) spaHandler() http.Handler {
	fileServer := http.FileServerFS(s.static)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if p == "" || p == "." || p == "index.html" {
			s.serveIndex(w, r)
			return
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
			s.serveIndex(w, r)
			return
		}
		http.NotFound(w, r)
	})
}

func (s *Server) serveIndex(w http.ResponseWriter, r *http.Request) {
	data, err := fs.ReadFile(s.static, "index.html")
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	href := "/"
	if s.basePath != "" {
		href = s.basePath + "/"
	}
	inject := fmt.Sprintf(`<base href="%s"><meta name="dockhand-base" content="%s">`, href, s.basePath)
	html := strings.Replace(string(data), "<head>", "<head>"+inject, 1)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-cache")
	_, _ = w.Write([]byte(html))
}
