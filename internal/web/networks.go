package web

import (
	"net"
	"net/http"

	"dockhand/internal/docker"
)

func (s *Server) registerNetworks(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/networks", s.handleNetworks)
	mux.HandleFunc("GET /api/networks/interfaces", s.handleNetworkInterfaces)
	mux.HandleFunc("POST /api/networks", s.handleCreateNetwork)
	mux.HandleFunc("POST /api/networks/prune", s.handlePruneNetworks)
	mux.HandleFunc("GET /api/networks/{id}", s.handleInspectNetwork)
	mux.HandleFunc("DELETE /api/networks/{id}", s.handleRemoveNetwork)
	mux.HandleFunc("POST /api/networks/{id}/connect", s.handleConnectNetwork)
	mux.HandleFunc("POST /api/networks/{id}/disconnect", s.handleDisconnectNetwork)
}

func (s *Server) handleNetworks(w http.ResponseWriter, r *http.Request) {
	list, err := s.docker.Networks(r.Context())
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleNetworkInterfaces(w http.ResponseWriter, r *http.Request) {
	ifaces, err := net.Interfaces()
	if err != nil {
		handleErr(w, err)
		return
	}
	names := make([]string, 0, len(ifaces))
	for _, iface := range ifaces {
		if iface.Flags&net.FlagLoopback != 0 || iface.Flags&net.FlagUp == 0 {
			continue
		}
		names = append(names, iface.Name)
	}
	writeJSON(w, http.StatusOK, names)
}

func (s *Server) handleCreateNetwork(w http.ResponseWriter, r *http.Request) {
	var req docker.CreateNetworkRequest
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	id, err := s.docker.CreateNetwork(r.Context(), req)
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"id": id})
}

func (s *Server) handlePruneNetworks(w http.ResponseWriter, r *http.Request) {
	out, err := s.docker.PruneNetworks(r.Context())
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"output": out})
}

func (s *Server) handleInspectNetwork(w http.ResponseWriter, r *http.Request) {
	detail, err := s.docker.InspectNetwork(r.Context(), r.PathValue("id"))
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, detail)
}

func (s *Server) handleRemoveNetwork(w http.ResponseWriter, r *http.Request) {
	out, err := s.docker.RemoveNetwork(r.Context(), r.PathValue("id"))
	if err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "output": out})
}

func (s *Server) handleConnectNetwork(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Container string `json:"container"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	if err := s.docker.ConnectNetwork(r.Context(), r.PathValue("id"), req.Container); err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleDisconnectNetwork(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Container string `json:"container"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		handleErr(w, err)
		return
	}
	if err := s.docker.DisconnectNetwork(r.Context(), r.PathValue("id"), req.Container); err != nil {
		handleErr(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
