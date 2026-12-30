// Package web serves the JSON API, the SSE streams and the embedded SPA.
package web

import (
	"io/fs"
	"net/http"
	"path"
	"strings"

	"dockhand/internal/docker"
	"dockhand/internal/stacks"
)

type Server struct {
	docker   *docker.Client
	stacks   *stacks.Service
	basePath string
	auth     *authState
	assets   *staticAssets
	index    *staticAsset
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
	srv := &Server{docker: d, stacks: st, basePath: opts.BasePath, auth: a}
	if static != nil {
		assets, err := buildStaticAssets(static)
		if err != nil {
			return nil, err
		}
		srv.assets = assets
		indexData, err := fs.ReadFile(static, "index.html")
		if err != nil {
			return nil, err
		}
		href := "/"
		if opts.BasePath != "" {
			href = opts.BasePath + "/"
		}
		inject := `<base href="` + href + `"><meta name="dockhand-base" content="` + opts.BasePath + `">`
		html := strings.Replace(string(indexData), "<head>", "<head>"+inject, 1)
		srv.index = newStaticAsset("index.html", []byte(html), "no-cache")
	}
	return srv, nil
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
	s.registerAuth(mux)
	if s.assets != nil {
		mux.Handle("/", s.spaHandler())
	}
	var h http.Handler = s.invalidateOverviewOnMutation(mux)
	h = s.authMiddleware(h)
	if s.basePath != "" {
		h = s.basePathMiddleware(h)
	}
	return h
}

// invalidateOverviewOnMutation clears the overview cache after API requests
// that may change Docker state (including streaming POST commands, which
// return when the command finishes).
func (s *Server) invalidateOverviewOnMutation(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") &&
			r.Method != http.MethodGet && r.Method != http.MethodHead {
			defer s.docker.InvalidateOverviewCache()
		}
		next.ServeHTTP(w, r)
	})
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
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.Header().Set("Allow", "GET, HEAD")
			http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
			return
		}
		p := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if p == "" || p == "." || p == "index.html" {
			s.serveIndex(w, r)
			return
		}
		if asset, ok := s.assets.files[p]; ok {
			asset.serve(w, r)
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
	if s.index == nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	s.index.serve(w, r)
}
