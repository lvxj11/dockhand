package web

import "net/http"

func (s *Server) registerImages(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/images", s.handleImages)
	mux.HandleFunc("POST /api/images/pull", s.handlePullImage)
	mux.HandleFunc("POST /api/images/prune", s.handlePruneImages)
	mux.HandleFunc("POST /api/images/tag", s.handleTagImage)
	mux.HandleFunc("GET /api/images/{id}", s.handleInspectImage)
	mux.HandleFunc("DELETE /api/images/{id}", s.handleRemoveImage)
	mux.HandleFunc("GET /api/images/{id}/history", s.handleImageHistory)
}

func (s *Server) handleImages(w http.ResponseWriter, r *http.Request) {
	list, err := s.docker.Images(r.Context())
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handlePullImage(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Ref string `json:"ref"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	lines, errCh, err := s.docker.PullImage(r.Context(), req.Ref)
	if err != nil {
		handleErr(w, err)
		return
	}
	streamCommand(w, r, lines, errCh)
}

func (s *Server) handlePruneImages(w http.ResponseWriter, r *http.Request) {
	var req struct {
		All bool `json:"all"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	out, err := s.docker.PruneImages(r.Context(), req.All)
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"output": out})
}

func (s *Server) handleTagImage(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Source string `json:"source"`
		Repo   string `json:"repo"`
		Tag    string `json:"tag"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	if err := s.docker.TagImage(r.Context(), req.Source, req.Repo, req.Tag); err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleInspectImage(w http.ResponseWriter, r *http.Request) {
	detail, err := s.docker.InspectImage(r.Context(), r.PathValue("id"))
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) handleRemoveImage(w http.ResponseWriter, r *http.Request) {
	out, err := s.docker.RemoveImage(r.Context(), r.PathValue("id"), queryBool(r, "force"))
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "output": out})
}

func (s *Server) handleImageHistory(w http.ResponseWriter, r *http.Request) {
	list, err := s.docker.ImageHistory(r.Context(), r.PathValue("id"))
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}
