package web

import "net/http"

func (s *Server) registerStacks(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/stacks", s.handleStacks)
	mux.HandleFunc("POST /api/stacks", s.handleCreateStack)
	mux.HandleFunc("POST /api/stacks/reference", s.handleReferenceStack)
	mux.HandleFunc("DELETE /api/stacks/{name}", s.handleDeleteStack)
	mux.HandleFunc("GET /api/stacks/{name}/file", s.handleStackFile)
	mux.HandleFunc("PUT /api/stacks/{name}/file", s.handleSaveStackFile)
	mux.HandleFunc("GET /api/stacks/{name}/ps", s.handleStackPS)
	mux.HandleFunc("POST /api/stacks/{name}/{action}", s.handleStackAction)
	mux.HandleFunc("GET /api/stacks/{name}/logs", s.handleStackLogs)
}

func (s *Server) handleStacks(w http.ResponseWriter, r *http.Request) {
	list, err := s.stacks.List(r.Context())
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleCreateStack(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name    string `json:"name"`
		Content string `json:"content"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	item, err := s.stacks.Create(req.Name, req.Content)
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleReferenceStack(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
		Dir  string `json:"dir"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	item, err := s.stacks.CreateReference(r.Context(), req.Name, req.Dir)
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleDeleteStack(w http.ResponseWriter, r *http.Request) {
	if err := s.stacks.Delete(r.Context(), r.PathValue("name")); err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleStackFile(w http.ResponseWriter, r *http.Request) {
	content, path, err := s.stacks.File(r.Context(), r.PathValue("name"))
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"content": content, "path": path})
}

func (s *Server) handleSaveStackFile(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Content string `json:"content"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	if err := s.stacks.SaveFile(r.Context(), r.PathValue("name"), req.Content); err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleStackPS(w http.ResponseWriter, r *http.Request) {
	list, err := s.stacks.PS(r.Context(), r.PathValue("name"))
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleStackAction(w http.ResponseWriter, r *http.Request) {
	lines, errCh, err := s.stacks.ActionStream(r.Context(), r.PathValue("name"), r.PathValue("action"))
	if err != nil {
		handleErr(w, err)
		return
	}
	streamCommand(w, r, lines, errCh)
}

func (s *Server) handleStackLogs(w http.ResponseWriter, r *http.Request) {
	tail, err := queryInt(r, "tail", 200, 0, 10000)
	if err != nil {
		handleErr(w, err)
		return
	}
	lines, errCh, err := s.stacks.Logs(r.Context(), r.PathValue("name"), tail)
	if err != nil {
		handleErr(w, err)
		return
	}
	streamCommand(w, r, lines, errCh)
}
