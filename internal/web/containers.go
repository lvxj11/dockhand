package web

import (
	"net/http"
	"time"

	"dockhand/internal/docker"
)

func (s *Server) registerContainers(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/containers", s.handleContainers)
	mux.HandleFunc("POST /api/containers", s.handleCreateContainer)
	mux.HandleFunc("GET /api/containers/{id}", s.handleInspectContainer)
	mux.HandleFunc("DELETE /api/containers/{id}", s.handleRemoveContainer)
	mux.HandleFunc("POST /api/containers/{id}/{action}", s.handleContainerAction)
	mux.HandleFunc("GET /api/containers/{id}/logs", s.handleContainerLogs)
	mux.HandleFunc("GET /api/containers/{id}/stats", s.handleContainerStats)
}

func (s *Server) handleContainers(w http.ResponseWriter, r *http.Request) {
	list, err := s.docker.Containers(r.Context())
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCreateContainer(w http.ResponseWriter, r *http.Request) {
	var req docker.CreateContainerRequest
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	id, err := s.docker.CreateContainer(r.Context(), req)
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"id": id})
}

func (s *Server) handleInspectContainer(w http.ResponseWriter, r *http.Request) {
	detail, err := s.docker.InspectContainer(r.Context(), r.PathValue("id"))
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) handleRemoveContainer(w http.ResponseWriter, r *http.Request) {
	out, err := s.docker.RemoveContainer(r.Context(), r.PathValue("id"), queryBool(r, "force"))
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "output": out})
}

func (s *Server) handleContainerAction(w http.ResponseWriter, r *http.Request) {
	out, err := s.docker.ContainerAction(r.Context(), r.PathValue("id"), r.PathValue("action"))
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "output": out})
}

func (s *Server) handleContainerLogs(w http.ResponseWriter, r *http.Request) {
	ref := r.PathValue("id")
	tail, err := queryInt(r, "tail", 200, 0, 10000)
	if err != nil {
		handleErr(w, err)
		return
	}
	lines, errCh, err := s.docker.ContainerLogs(r.Context(), ref, tail, queryBool(r, "timestamps"))
	if err != nil {
		handleErr(w, err)
		return
	}
	sse, ok := newSSE(w)
	if !ok {
		return
	}
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ticker.C:
			if !sse.Event("ping", struct{}{}) {
				return
			}
		case line, ok := <-lines:
			if !ok {
				if err, ok := <-errCh; ok && err != nil {
					sse.Event("error", map[string]string{"error": err.Error()})
				} else {
					sse.Event("done", struct{}{})
				}
				return
			}
			if !sse.Event("log", line) {
				return
			}
		}
	}
}

func (s *Server) handleContainerStats(w http.ResponseWriter, r *http.Request) {
	stats, errCh, err := s.docker.ContainerStatsStream(r.Context(), r.PathValue("id"))
	if err != nil {
		handleErr(w, err)
		return
	}
	sse, ok := newSSE(w)
	if !ok {
		return
	}
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ticker.C:
			if !sse.Event("ping", struct{}{}) {
				return
			}
		case st, ok := <-stats:
			if !ok {
				if err, ok := <-errCh; ok && err != nil {
					sse.Event("error", map[string]string{"error": err.Error()})
				} else {
					sse.Event("done", struct{}{})
				}
				return
			}
			if !sse.Event("stats", st) {
				return
			}
		}
	}
}
