package web

import (
	"net/http"
)

func (s *Server) registerSystem(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/overview", s.handleOverview)
	mux.HandleFunc("GET /api/system/df", s.handleDiskUsage)
	mux.HandleFunc("POST /api/system/prune", s.handlePruneSystem)
	mux.HandleFunc("GET /api/settings", s.handleSettings)
}

type healthResponse struct {
	Status        string `json:"status"`
	DockerOk      bool   `json:"dockerOk"`
	DockerVersion string `json:"dockerVersion"`
	Error         string `json:"error,omitempty"`
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	ver, err := s.docker.Version(r.Context())
	resp := healthResponse{Status: "ok", DockerVersion: ver, DockerOk: err == nil}
	if err != nil {
		resp.Status = "degraded"
		resp.Error = err.Error()
	}
	writeJSON(w, http.StatusOK, resp)
}

func (s *Server) handleOverview(w http.ResponseWriter, r *http.Request) {
	ov, err := s.docker.Overview(r.Context())
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, ov)
}

func (s *Server) handleDiskUsage(w http.ResponseWriter, r *http.Request) {
	list, err := s.docker.DiskUsage(r.Context())
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

type systemPruneRequest struct {
	All     bool `json:"all"`
	Volumes bool `json:"volumes"`
}

func (s *Server) handlePruneSystem(w http.ResponseWriter, r *http.Request) {
	var req systemPruneRequest
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	out, err := s.docker.PruneSystem(r.Context(), req.All, req.Volumes)
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"output": out})
}

func (s *Server) handleSettings(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"stacksDir": s.stacks.Dir})
}
