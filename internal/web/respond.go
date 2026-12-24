package web

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"time"

	"dockhand/internal/docker"
	"dockhand/internal/stacks"
)

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func handleErr(w http.ResponseWriter, err error) {
	status := http.StatusInternalServerError
	if errors.Is(err, docker.ErrInvalid) || errors.Is(err, stacks.ErrInvalid) {
		status = http.StatusBadRequest
	}
	writeError(w, status, err.Error())
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		return fmt.Errorf("%w: 请求体解析失败: %v", docker.ErrInvalid, err)
	}
	return nil
}

func queryInt(r *http.Request, name string, def, min, max int) (int, error) {
	raw := r.URL.Query().Get(name)
	if raw == "" {
		return def, nil
	}
	v, err := strconv.Atoi(raw)
	if err != nil || v < min || v > max {
		return 0, fmt.Errorf("%w: 参数 %s 必须在 %d-%d 之间", docker.ErrInvalid, name, min, max)
	}
	return v, nil
}

func queryBool(r *http.Request, name string) bool {
	v := r.URL.Query().Get(name)
	return v == "1" || v == "true" || v == "yes"
}

type sseStream struct {
	w http.ResponseWriter
	f http.Flusher
}

func newSSE(w http.ResponseWriter) (*sseStream, bool) {
	f, ok := w.(http.Flusher)
	if !ok {
		writeError(w, http.StatusInternalServerError, "streaming unsupported")
		return nil, false
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-cache")
	h.Set("Connection", "keep-alive")
	h.Set("X-Accel-Buffering", "no")
	w.WriteHeader(http.StatusOK)
	return &sseStream{w: w, f: f}, true
}

func (s *sseStream) Event(event string, data any) bool {
	b, err := json.Marshal(data)
	if err != nil {
		return false
	}
	if _, err := fmt.Fprintf(s.w, "event: %s\ndata: %s\n\n", event, b); err != nil {
		return false
	}
	s.f.Flush()
	return true
}

// streamCommand forwards command output lines as SSE `progress` events and
// finishes with `done` or `error`.
func streamCommand(w http.ResponseWriter, r *http.Request, lines <-chan string, errCh <-chan error) {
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
			if !sse.Event("progress", map[string]string{"line": line}) {
				return
			}
		}
	}
}
