package web

import (
	"fmt"
	"net/http"
	"sort"
	"sync"
	"time"

	"dockhand/internal/docker"
)

func (s *Server) registerImages(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/images", s.handleImages)
	mux.HandleFunc("POST /api/images/pull", s.handlePullImage)
	mux.HandleFunc("POST /api/images/pull-all", s.handlePullAllImages)
	mux.HandleFunc("POST /api/images/check-updates", s.handleCheckImageUpdates)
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

func collectImageRefs(imgs []docker.ImageSummary) []string {
	seen := make(map[string]bool, len(imgs))
	refs := make([]string, 0, len(imgs))
	for _, img := range imgs {
		if img.Repository == "" || img.Repository == "<none>" || img.Tag == "" || img.Tag == "<none>" {
			continue
		}
		ref := img.Repository + ":" + img.Tag
		if seen[ref] {
			continue
		}
		seen[ref] = true
		refs = append(refs, ref)
	}
	sort.Strings(refs)
	return refs
}

func (s *Server) handleCheckImageUpdates(w http.ResponseWriter, r *http.Request) {
	imgs, err := s.docker.Images(r.Context())
	if err != nil {
		handleErr(w, err)
		return
	}
	refs := collectImageRefs(imgs)
	results := make([]docker.ImageUpdateCheck, len(refs))
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup
	for i, ref := range refs {
		wg.Add(1)
		go func(i int, ref string) {
			defer wg.Done()
			select {
			case sem <- struct{}{}:
			case <-r.Context().Done():
				results[i] = docker.ImageUpdateCheck{Ref: ref, Status: "unknown", Error: "请求已取消"}
				return
			}
			defer func() { <-sem }()
			results[i] = s.docker.CheckImageUpdate(r.Context(), ref)
		}(i, ref)
	}
	wg.Wait()
	writeJSON(w, http.StatusOK, results)
}

func (s *Server) handlePullAllImages(w http.ResponseWriter, r *http.Request) {
	sse, ok := newSSE(w)
	if !ok {
		return
	}
	type pullAllSummary struct {
		Updated []string `json:"updated"`
		Failed  []string `json:"failed"`
	}
	type pullEvent struct {
		line    string
		summary *pullAllSummary
		err     error
	}
	ctx := r.Context()
	evCh := make(chan pullEvent, 64)
	send := func(ev pullEvent) bool {
		select {
		case evCh <- ev:
			return true
		case <-ctx.Done():
			return false
		}
	}
	go func() {
		defer close(evCh)
		imgs, err := s.docker.Images(ctx)
		if err != nil {
			send(pullEvent{err: err})
			return
		}
		refs := collectImageRefs(imgs)
		summary := &pullAllSummary{Updated: []string{}, Failed: []string{}}
		if len(refs) == 0 {
			if !send(pullEvent{line: "没有可更新的带标签镜像"}) {
				return
			}
		}
		for _, ref := range refs {
			if ctx.Err() != nil {
				return
			}
			if digests, err := s.docker.ImageRepoDigests(ctx, ref); err == nil && len(digests) == 0 {
				if !send(pullEvent{line: "[跳过] " + ref + "（本地镜像，无仓库摘要）"}) {
					return
				}
				continue
			}
			if !send(pullEvent{line: "== " + ref + " =="}) {
				return
			}
			before, _ := s.docker.ImageID(ctx, ref)
			lines, errCh, err := s.docker.PullImage(ctx, ref)
			if err != nil {
				summary.Failed = append(summary.Failed, ref)
				if !send(pullEvent{line: fmt.Sprintf("[失败] %s: %v", ref, err)}) {
					return
				}
				continue
			}
			for line := range lines {
				if !send(pullEvent{line: line}) {
					return
				}
			}
			if err, ok := <-errCh; ok && err != nil {
				summary.Failed = append(summary.Failed, ref)
				if !send(pullEvent{line: fmt.Sprintf("[失败] %s: %v", ref, err)}) {
					return
				}
				continue
			}
			after, err := s.docker.ImageID(ctx, ref)
			if err == nil && before != "" && after != "" && before != after {
				summary.Updated = append(summary.Updated, ref)
				if !send(pullEvent{line: fmt.Sprintf("[已更新] %s", ref)}) {
					return
				}
			} else if !send(pullEvent{line: fmt.Sprintf("[无变化] %s", ref)}) {
				return
			}
		}
		send(pullEvent{summary: summary})
	}()
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if !sse.Event("ping", struct{}{}) {
				return
			}
		case ev, ok := <-evCh:
			if !ok {
				return
			}
			if ev.err != nil {
				sse.Event("error", map[string]string{"error": ev.err.Error()})
				return
			}
			if ev.summary != nil {
				sse.Event("updated", ev.summary)
				if len(ev.summary.Failed) > 0 {
					sse.Event("error", map[string]string{
						"error": fmt.Sprintf("%d 个镜像拉取失败，详见输出", len(ev.summary.Failed)),
					})
				} else {
					sse.Event("done", struct{}{})
				}
				return
			}
			if !sse.Event("progress", map[string]string{"line": ev.line}) {
				return
			}
		}
	}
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
