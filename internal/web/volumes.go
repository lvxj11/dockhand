package web

import (
	"net/http"

	"dockhand/internal/docker"
)

func (s *Server) registerVolumes(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/volumes", s.handleVolumes)
	mux.HandleFunc("POST /api/volumes", s.handleCreateVolume)
	mux.HandleFunc("POST /api/volumes/prune", s.handlePruneVolumes)
	mux.HandleFunc("GET /api/volumes/{name}", s.handleInspectVolume)
	mux.HandleFunc("DELETE /api/volumes/{name}", s.handleRemoveVolume)
}

func (s *Server) handleVolumes(w http.ResponseWriter, r *http.Request) {
	list, err := s.docker.Volumes(r.Context())
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCreateVolume(w http.ResponseWriter, r *http.Request) {
	var req docker.CreateVolumeRequest
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	detail, err := s.docker.CreateVolume(r.Context(), req)
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) handlePruneVolumes(w http.ResponseWriter, r *http.Request) {
	var req struct {
		All bool `json:"all"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	out, err := s.docker.PruneVolumes(r.Context(), req.All)
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"output": out})
}

func (s *Server) handleInspectVolume(w http.ResponseWriter, r *http.Request) {
	detail, err := s.docker.InspectVolume(r.Context(), r.PathValue("name"))
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) handleRemoveVolume(w http.ResponseWriter, r *http.Request) {
	out, err := s.docker.RemoveVolume(r.Context(), r.PathValue("name"))
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "output": out})
}
