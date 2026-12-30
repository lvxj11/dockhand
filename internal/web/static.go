package web

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"mime"
	"net/http"
	"path"
	"strconv"
	"strings"
)

const minGzipSize = 1024

var staticMIME = map[string]string{
	".js":    "text/javascript; charset=utf-8",
	".mjs":   "text/javascript; charset=utf-8",
	".css":   "text/css; charset=utf-8",
	".html":  "text/html; charset=utf-8",
	".svg":   "image/svg+xml",
	".json":  "application/json; charset=utf-8",
	".png":   "image/png",
	".jpg":   "image/jpeg",
	".jpeg":  "image/jpeg",
	".ico":   "image/x-icon",
	".webp":  "image/webp",
	".woff2": "font/woff2",
	".txt":   "text/plain; charset=utf-8",
}

type staticAsset struct {
	data         []byte
	gzipData     []byte
	contentType  string
	etag         string
	gzipETag     string
	cacheControl string
}

func newStaticAsset(name string, data []byte, cacheControl string) *staticAsset {
	ext := strings.ToLower(path.Ext(name))
	ct := staticMIME[ext]
	if ct == "" {
		ct = mime.TypeByExtension(ext)
	}
	if ct == "" {
		ct = http.DetectContentType(data)
	}
	sum := sha256.Sum256(data)
	hexSum := hex.EncodeToString(sum[:8])
	a := &staticAsset{
		data:         data,
		contentType:  ct,
		etag:         `"` + hexSum + `"`,
		cacheControl: cacheControl,
	}
	if len(data) >= minGzipSize && isCompressible(ext, ct) {
		var buf bytes.Buffer
		zw, _ := gzip.NewWriterLevel(&buf, gzip.DefaultCompression)
		_, _ = zw.Write(data)
		_ = zw.Close()
		if buf.Len() < len(data) {
			a.gzipData = buf.Bytes()
			a.gzipETag = `"` + hexSum + `-gz"`
		}
	}
	return a
}

func isCompressible(ext, contentType string) bool {
	switch ext {
	case ".js", ".mjs", ".css", ".html", ".svg", ".json", ".txt", ".xml", ".map":
		return true
	}
	return strings.HasPrefix(contentType, "text/") ||
		strings.Contains(contentType, "javascript") ||
		strings.Contains(contentType, "json")
}

type staticAssets struct {
	files map[string]*staticAsset
}

func buildStaticAssets(fsys fs.FS) (*staticAssets, error) {
	assets := &staticAssets{files: map[string]*staticAsset{}}
	err := fs.WalkDir(fsys, ".", func(name string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if d.IsDir() {
			return nil
		}
		data, err := fs.ReadFile(fsys, name)
		if err != nil {
			return err
		}
		clean := strings.TrimPrefix(path.Clean("/"+name), "/")
		if clean == "index.html" {
			return nil
		}
		cacheControl := "public, max-age=86400"
		if strings.HasPrefix(clean, "assets/") {
			cacheControl = "public, max-age=31536000, immutable"
		}
		assets.files[clean] = newStaticAsset(clean, data, cacheControl)
		return nil
	})
	if err != nil {
		return nil, err
	}
	return assets, nil
}

func acceptsGzip(header string) bool {
	for _, part := range strings.Split(header, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		name, params, _ := strings.Cut(part, ";")
		if !strings.EqualFold(strings.TrimSpace(name), "gzip") {
			continue
		}
		rejected := false
		for _, kv := range strings.Split(params, ";") {
			k, v, ok := strings.Cut(strings.TrimSpace(kv), "=")
			if !ok || !strings.EqualFold(strings.TrimSpace(k), "q") {
				continue
			}
			if q, err := strconv.ParseFloat(strings.TrimSpace(v), 64); err == nil && q <= 0 {
				rejected = true
			}
		}
		if !rejected {
			return true
		}
	}
	return false
}

func etagMatches(header, etag string) bool {
	header = strings.TrimSpace(header)
	if header == "" {
		return false
	}
	if header == "*" {
		return true
	}
	for _, candidate := range strings.Split(header, ",") {
		candidate = strings.TrimSpace(candidate)
		candidate = strings.TrimPrefix(candidate, "W/")
		if candidate == etag {
			return true
		}
	}
	return false
}

func (a *staticAsset) serve(w http.ResponseWriter, r *http.Request) {
	useGzip := a.gzipData != nil && acceptsGzip(r.Header.Get("Accept-Encoding"))
	etag := a.etag
	if useGzip {
		etag = a.gzipETag
	}
	h := w.Header()
	h.Set("Content-Type", a.contentType)
	h.Set("ETag", etag)
	h.Set("Cache-Control", a.cacheControl)
	if a.gzipData != nil {
		h.Add("Vary", "Accept-Encoding")
	}
	if etagMatches(r.Header.Get("If-None-Match"), etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	if useGzip {
		h.Set("Content-Encoding", "gzip")
		h.Set("Content-Length", strconv.Itoa(len(a.gzipData)))
	} else {
		h.Set("Content-Length", strconv.Itoa(len(a.data)))
	}
	w.WriteHeader(http.StatusOK)
	if r.Method == http.MethodHead {
		return
	}
	if useGzip {
		_, _ = w.Write(a.gzipData)
	} else {
		_, _ = w.Write(a.data)
	}
}
