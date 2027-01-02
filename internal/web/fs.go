package web

import (
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const maxFSFileSize = 1 << 20 // 1 MiB, matches compose size limit

type fsEntry struct {
	Name string `json:"name"`
	Path string `json:"path"`
}

type fsListResponse struct {
	Path   string    `json:"path"`
	Parent string    `json:"parent"`
	Dirs   []fsEntry `json:"dirs"`
	Files  []fsEntry `json:"files"`
}

func isYAMLFile(name string) bool {
	switch strings.ToLower(filepath.Ext(name)) {
	case ".yaml", ".yml":
		return true
	}
	return false
}

func (s *Server) defaultFSPath() string {
	dir := s.stacks.Dir
	if dir == "" {
		dir = "/"
	}
	if abs, err := filepath.Abs(dir); err == nil {
		dir = abs
	}
	return dir
}

func cleanFSPath(raw, fallback string) (string, string) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		raw = fallback
	}
	if !filepath.IsAbs(raw) {
		return "", "路径必须是绝对路径"
	}
	return filepath.Clean(raw), ""
}

func (s *Server) registerFS(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/fs/list", s.handleFSList)
	mux.HandleFunc("GET /api/fs/read", s.handleFSRead)
}

func (s *Server) handleFSList(w http.ResponseWriter, r *http.Request) {
	p, msg := cleanFSPath(r.URL.Query().Get("path"), s.defaultFSPath())
	if msg != "" {
		writeError(w, http.StatusBadRequest, msg)
		return
	}
	fi, err := os.Stat(p)
	if err != nil {
		writeFSListError(w, p, err)
		return
	}
	if !fi.IsDir() {
		writeError(w, http.StatusBadRequest, "不是目录: "+p)
		return
	}
	entries, err := os.ReadDir(p)
	if err != nil {
		writeFSListError(w, p, err)
		return
	}
	resp := fsListResponse{
		Path:  p,
		Dirs:  []fsEntry{},
		Files: []fsEntry{},
	}
	if p != "/" {
		resp.Parent = filepath.Dir(p)
	}
	for _, e := range entries {
		full := filepath.Join(p, e.Name())
		if e.IsDir() {
			resp.Dirs = append(resp.Dirs, fsEntry{Name: e.Name(), Path: full})
			continue
		}
		mode := e.Type()
		if mode&os.ModeSymlink != 0 {
			info, err := os.Stat(full)
			if err != nil {
				continue
			}
			switch {
			case info.IsDir():
				resp.Dirs = append(resp.Dirs, fsEntry{Name: e.Name(), Path: full})
			case info.Mode().IsRegular() && isYAMLFile(e.Name()):
				resp.Files = append(resp.Files, fsEntry{Name: e.Name(), Path: full})
			}
			continue
		}
		if mode.IsRegular() && isYAMLFile(e.Name()) {
			resp.Files = append(resp.Files, fsEntry{Name: e.Name(), Path: full})
		}
	}
	sort.Slice(resp.Dirs, func(i, j int) bool { return resp.Dirs[i].Name < resp.Dirs[j].Name })
	sort.Slice(resp.Files, func(i, j int) bool { return resp.Files[i].Name < resp.Files[j].Name })
	writeJSON(w, http.StatusOK, resp)
}

func writeFSListError(w http.ResponseWriter, p string, err error) {
	switch {
	case errors.Is(err, os.ErrPermission):
		writeError(w, http.StatusForbidden, "无权限访问该目录: "+p+"。请检查目录权限；fnOS 请在应用设置中为 Dockhand 授权该目录")
	case errors.Is(err, os.ErrNotExist):
		writeError(w, http.StatusNotFound, "目录不存在或已被移除: "+p)
	default:
		writeError(w, http.StatusBadRequest, "读取目录失败: "+err.Error())
	}
}

func (s *Server) handleFSRead(w http.ResponseWriter, r *http.Request) {
	raw := strings.TrimSpace(r.URL.Query().Get("path"))
	if raw == "" {
		writeError(w, http.StatusBadRequest, "缺少文件路径")
		return
	}
	p, msg := cleanFSPath(raw, "")
	if msg != "" {
		writeError(w, http.StatusBadRequest, msg)
		return
	}
	fi, err := os.Stat(p)
	if err != nil {
		writeError(w, http.StatusBadRequest, "文件不存在或无法访问: "+p)
		return
	}
	if !fi.Mode().IsRegular() {
		writeError(w, http.StatusBadRequest, "不是普通文件: "+p)
		return
	}
	if !isYAMLFile(p) {
		writeError(w, http.StatusBadRequest, "只能导入 .yaml 或 .yml 文件")
		return
	}
	if fi.Size() > maxFSFileSize {
		writeError(w, http.StatusBadRequest, "文件超过 1MB 限制")
		return
	}
	data, err := os.ReadFile(p)
	if err != nil {
		writeError(w, http.StatusBadRequest, "读取文件失败: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{
		"path":    p,
		"content": string(data),
	})
}
