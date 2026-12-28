package docker

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

type registryImageRef struct {
	host string
	repo string
	tag  string
}

func parseRegistryImageRef(ref string) (registryImageRef, error) {
	name := ref
	tag := "latest"
	lastColon := strings.LastIndex(ref, ":")
	lastSlash := strings.LastIndex(ref, "/")
	if lastColon > lastSlash {
		name, tag = ref[:lastColon], ref[lastColon+1:]
	}
	if name == "" || tag == "" {
		return registryImageRef{}, fmt.Errorf("镜像引用不合法: %s", ref)
	}
	host := "registry-1.docker.io"
	repo := name
	if i := strings.Index(name, "/"); i >= 0 {
		first := name[:i]
		if strings.ContainsAny(first, ".:") || first == "localhost" {
			host = first
			repo = name[i+1:]
			if host == "docker.io" || host == "index.docker.io" {
				host = "registry-1.docker.io"
			}
		}
	} else {
		repo = "library/" + name
	}
	return registryImageRef{host: host, repo: repo, tag: tag}, nil
}

func dockerCredentials(host string) (user, pass string) {
	dir := os.Getenv("DOCKER_CONFIG")
	if dir == "" {
		home, err := os.UserHomeDir()
		if err != nil {
			return "", ""
		}
		dir = filepath.Join(home, ".docker")
	}
	data, err := os.ReadFile(filepath.Join(dir, "config.json"))
	if err != nil {
		return "", ""
	}
	var cfg struct {
		Auths map[string]struct {
			Auth     string `json:"auth"`
			Username string `json:"username"`
			Password string `json:"password"`
		} `json:"auths"`
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		return "", ""
	}
	candidates := []string{host, "https://" + host, "https://" + host + "/v1/", "http://" + host}
	if host == "registry-1.docker.io" {
		candidates = append(candidates, "https://index.docker.io/v1/", "index.docker.io", "docker.io")
	}
	for _, key := range candidates {
		a, ok := cfg.Auths[key]
		if !ok {
			continue
		}
		if a.Username != "" || a.Password != "" {
			return a.Username, a.Password
		}
		if a.Auth != "" {
			if raw, err := base64.StdEncoding.DecodeString(a.Auth); err == nil {
				if u, p, ok := strings.Cut(string(raw), ":"); ok {
					return u, p
				}
			}
		}
	}
	return "", ""
}

func parseAuthParams(s string) map[string]string {
	out := map[string]string{}
	for _, part := range strings.Split(s, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		k, v, ok := strings.Cut(part, "=")
		if !ok {
			continue
		}
		out[strings.ToLower(strings.TrimSpace(k))] = strings.Trim(strings.TrimSpace(v), `"`)
	}
	return out
}

func fetchRegistryToken(ctx context.Context, client *http.Client, challenge, user, pass string) (string, error) {
	if !strings.HasPrefix(strings.ToLower(challenge), "bearer ") {
		return "", fmt.Errorf("registry authentication required")
	}
	params := parseAuthParams(strings.TrimSpace(challenge[len("bearer "):]))
	realm := params["realm"]
	if realm == "" {
		return "", fmt.Errorf("registry auth challenge missing realm")
	}
	u, err := url.Parse(realm)
	if err != nil {
		return "", err
	}
	q := u.Query()
	if params["service"] != "" {
		q.Set("service", params["service"])
	}
	if params["scope"] != "" {
		q.Set("scope", params["scope"])
	}
	u.RawQuery = q.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "dockhand")
	if user != "" {
		req.SetBasicAuth(user, pass)
	}
	resp, err := client.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("registry token request failed: %s", resp.Status)
	}
	var body struct {
		Token       string `json:"token"`
		AccessToken string `json:"access_token"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body); err != nil {
		return "", err
	}
	if body.Token != "" {
		return body.Token, nil
	}
	if body.AccessToken != "" {
		return body.AccessToken, nil
	}
	return "", fmt.Errorf("registry token response is empty")
}

// RemoteImageDigest resolves the registry manifest/index digest for ref. It
// queries the registry HTTP API so the digest matches Docker's RepoDigests.
func (c *Client) RemoteImageDigest(ctx context.Context, ref string) (string, error) {
	parsed, err := parseRegistryImageRef(ref)
	if err != nil {
		return "", err
	}
	user, pass := dockerCredentials(parsed.host)
	httpClient := &http.Client{Timeout: 15 * time.Second}
	manifestURL := fmt.Sprintf("https://%s/v2/%s/manifests/%s", parsed.host, parsed.repo, parsed.tag)
	accept := strings.Join([]string{
		"application/vnd.oci.image.index.v1+json",
		"application/vnd.docker.distribution.manifest.list.v2+json",
		"application/vnd.oci.image.manifest.v1+json",
		"application/vnd.docker.distribution.manifest.v2+json",
	}, ", ")
	do := func(token string) (*http.Response, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, manifestURL, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Accept", accept)
		req.Header.Set("User-Agent", "dockhand")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		} else if user != "" {
			req.SetBasicAuth(user, pass)
		}
		return httpClient.Do(req)
	}
	resp, err := do("")
	if err != nil {
		return "", err
	}
	if resp.StatusCode == http.StatusUnauthorized {
		challenge := resp.Header.Get("Www-Authenticate")
		resp.Body.Close()
		token, err := fetchRegistryToken(ctx, httpClient, challenge, user, pass)
		if err != nil {
			return "", err
		}
		resp, err = do(token)
		if err != nil {
			return "", err
		}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		msg := strings.TrimSpace(string(body))
		if msg == "" {
			msg = resp.Status
		}
		return "", fmt.Errorf("registry %s: %s", parsed.host, msg)
	}
	if digest := resp.Header.Get("Docker-Content-Digest"); digest != "" {
		return digest, nil
	}
	h := sha256.New()
	if _, err := io.Copy(h, io.LimitReader(resp.Body, 8<<20)); err != nil {
		return "", err
	}
	return "sha256:" + hex.EncodeToString(h.Sum(nil)), nil
}
