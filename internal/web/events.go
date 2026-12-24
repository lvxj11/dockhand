package web

import (
	"net/http"
	"time"
)

func (s *Server) registerEvents(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/events", s.handleEvents)
}

func (s *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	sse, ok := newSSE(w)
	if !ok {
		return
	}
	events, errCh := s.docker.Events(r.Context())
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	if !sse.Event("ping", struct{}{}) {
		return
	}
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ticker.C:
			if !sse.Event("ping", struct{}{}) {
				return
			}
		case line, ok := <-events:
			if !ok {
				if err, ok := <-errCh; ok && err != nil {
					sse.Event("error", map[string]string{"error": err.Error()})
				}
				return
			}
			if !sse.EventRaw("docker", line) {
				return
			}
		}
	}
}

// EventRaw sends an already-encoded JSON payload as the SSE data field.
func (s *sseStream) EventRaw(event, rawJSON string) bool {
	if _, err := s.w.Write([]byte("event: " + event + "\ndata: " + rawJSON + "\n\n")); err != nil {
		return false
	}
	s.f.Flush()
	return true
}
