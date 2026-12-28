package docker

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"
)

type ImageSummary struct {
	ID           string `json:"ID"`
	Repository   string `json:"Repository"`
	Tag          string `json:"Tag"`
	Digest       string `json:"Digest"`
	Size         string `json:"Size"`
	CreatedSince string `json:"CreatedSince"`
	CreatedAt    string `json:"CreatedAt"`
	Containers   string `json:"Containers"`
}

func (c *Client) Images(ctx context.Context) ([]ImageSummary, error) {
	out, err := c.runTimeout(ctx, 15*time.Second, "images", "--format", "{{json .}}")
	if err != nil {
		return nil, err
	}
	return decodeLines[ImageSummary](out)
}

type ImageConfig struct {
	Env          []string          `json:"env"`
	Cmd          []string          `json:"cmd"`
	Entrypoint   []string          `json:"entrypoint"`
	WorkingDir   string            `json:"workingDir"`
	Labels       map[string]string `json:"labels"`
	ExposedPorts []string          `json:"exposedPorts"`
}

type ImageDetail struct {
	ID           string      `json:"id"`
	RepoTags     []string    `json:"repoTags"`
	RepoDigests  []string    `json:"repoDigests"`
	Created      string      `json:"created"`
	Size         int64       `json:"size"`
	Architecture string      `json:"architecture"`
	OS           string      `json:"os"`
	Author       string      `json:"author"`
	Config       ImageConfig `json:"config"`
}

type rawImageInspect struct {
	ID           string   `json:"Id"`
	RepoTags     []string `json:"RepoTags"`
	RepoDigests  []string `json:"RepoDigests"`
	Created      string   `json:"Created"`
	Size         int64    `json:"Size"`
	Architecture string   `json:"Architecture"`
	Os           string   `json:"Os"`
	Author       string   `json:"Author"`
	Config       struct {
		Env          []string          `json:"Env"`
		Cmd          []string          `json:"Cmd"`
		Entrypoint   []string          `json:"Entrypoint"`
		WorkingDir   string            `json:"WorkingDir"`
		Labels       map[string]string `json:"Labels"`
		ExposedPorts map[string]any    `json:"ExposedPorts"`
	} `json:"Config"`
}

func (c *Client) InspectImage(ctx context.Context, ref string) (*ImageDetail, error) {
	if !validImageRef(ref) {
		return nil, invalidf("镜像标识不合法")
	}
	out, err := c.Run(ctx, "image", "inspect", ref)
	if err != nil {
		return nil, err
	}
	var raws []rawImageInspect
	if err := json.Unmarshal([]byte(out), &raws); err != nil {
		return nil, fmt.Errorf("decode image inspect: %w", err)
	}
	if len(raws) == 0 {
		return nil, fmt.Errorf("image inspect returned no data")
	}
	r := raws[0]
	d := &ImageDetail{
		ID:           r.ID,
		RepoTags:     nonNil(r.RepoTags),
		RepoDigests:  nonNil(r.RepoDigests),
		Created:      r.Created,
		Size:         r.Size,
		Architecture: r.Architecture,
		OS:           r.Os,
		Author:       r.Author,
		Config: ImageConfig{
			Env:          nonNil(r.Config.Env),
			Cmd:          nonNil(r.Config.Cmd),
			Entrypoint:   nonNil(r.Config.Entrypoint),
			WorkingDir:   r.Config.WorkingDir,
			Labels:       r.Config.Labels,
			ExposedPorts: make([]string, 0, len(r.Config.ExposedPorts)),
		},
	}
	if d.Config.Labels == nil {
		d.Config.Labels = map[string]string{}
	}
	for p := range r.Config.ExposedPorts {
		d.Config.ExposedPorts = append(d.Config.ExposedPorts, p)
	}
	return d, nil
}

type ImageHistoryEntry struct {
	ID           string `json:"ID"`
	CreatedSince string `json:"CreatedSince"`
	CreatedAt    string `json:"CreatedAt"`
	CreatedBy    string `json:"CreatedBy"`
	Size         string `json:"Size"`
	Comment      string `json:"Comment"`
}

func (c *Client) ImageHistory(ctx context.Context, ref string) ([]ImageHistoryEntry, error) {
	if !validImageRef(ref) {
		return nil, invalidf("镜像标识不合法")
	}
	out, err := c.Run(ctx, "history", "--no-trunc", "--format", "{{json .}}", ref)
	if err != nil {
		return nil, err
	}
	return decodeLines[ImageHistoryEntry](out)
}

// PullImage streams `docker pull` output.
func (c *Client) PullImage(ctx context.Context, ref string) (<-chan string, <-chan error, error) {
	if !validImageRef(ref) {
		return nil, nil, invalidf("镜像名不合法")
	}
	lines, errCh := c.RunCombinedStream(ctx, "pull", ref)
	return lines, errCh, nil
}

func (c *Client) RemoveImage(ctx context.Context, ref string, force bool) (string, error) {
	if !validImageRef(ref) {
		return "", invalidf("镜像标识不合法")
	}
	args := []string{"rmi"}
	if force {
		args = append(args, "-f")
	}
	args = append(args, ref)
	return c.Run(ctx, args...)
}

func (c *Client) TagImage(ctx context.Context, source, repo, tag string) error {
	if !validImageRef(source) {
		return invalidf("源镜像不合法")
	}
	if !validImageRepo(repo) {
		return invalidf("目标仓库名不合法")
	}
	if !tagRe.MatchString(tag) {
		return invalidf("标签名不合法")
	}
	_, err := c.Run(ctx, "tag", source, repo+":"+tag)
	return err
}

func (c *Client) ImageID(ctx context.Context, ref string) (string, error) {
	if !validImageRef(ref) {
		return "", invalidf("镜像标识不合法")
	}
	out, err := c.runTimeout(ctx, 5*time.Second, "image", "inspect", "--format", "{{.Id}}", ref)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out), nil
}

func (c *Client) ImageRepoDigests(ctx context.Context, ref string) ([]string, error) {
	if !validImageRef(ref) {
		return nil, invalidf("镜像标识不合法")
	}
	out, err := c.runTimeout(ctx, 5*time.Second, "image", "inspect", "--format", "{{json .RepoDigests}}", ref)
	if err != nil {
		return nil, err
	}
	var digests []string
	if err := json.Unmarshal([]byte(strings.TrimSpace(out)), &digests); err != nil {
		return nil, fmt.Errorf("decode repo digests: %w", err)
	}
	return digests, nil
}

type ImageUpdateCheck struct {
	Ref          string `json:"ref"`
	Status       string `json:"status"` // update | latest | local | unknown
	RemoteDigest string `json:"remoteDigest,omitempty"`
	Error        string `json:"error,omitempty"`
}

func (c *Client) CheckImageUpdate(ctx context.Context, ref string) ImageUpdateCheck {
	res := ImageUpdateCheck{Ref: ref}
	localDigests, err := c.ImageRepoDigests(ctx, ref)
	if err != nil {
		res.Status = "unknown"
		res.Error = err.Error()
		return res
	}
	if len(localDigests) == 0 {
		res.Status = "local"
		return res
	}
	remote, err := c.RemoteImageDigest(ctx, ref)
	if err != nil {
		res.Status = "unknown"
		res.Error = err.Error()
		return res
	}
	res.RemoteDigest = remote
	for _, d := range localDigests {
		if i := strings.LastIndex(d, "@"); i >= 0 {
			d = d[i+1:]
		}
		if d == remote {
			res.Status = "latest"
			return res
		}
	}
	res.Status = "update"
	return res
}

func (c *Client) PruneImages(ctx context.Context, all bool) (string, error) {
	args := []string{"image", "prune", "-f"}
	if all {
		args = append(args, "-a")
	}
	return c.runTimeout(ctx, 2*time.Minute, args...)
}
