package docker

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"
)

// --- volumes ---

type VolumeSummary struct {
	Name       string `json:"Name"`
	Driver     string `json:"Driver"`
	Scope      string `json:"Scope"`
	Mountpoint string `json:"Mountpoint"`
	Labels     string `json:"Labels"`
	CreatedAt  string `json:"CreatedAt,omitempty"`
	InUse      bool   `json:"inUse"`
}

type VolumeDetail struct {
	Name       string            `json:"name"`
	Driver     string            `json:"driver"`
	Mountpoint string            `json:"mountpoint"`
	CreatedAt  string            `json:"createdAt"`
	Scope      string            `json:"scope"`
	Labels     map[string]string `json:"labels"`
	Options    map[string]string `json:"options"`
}

type CreateVolumeRequest struct {
	Name    string            `json:"name"`
	Driver  string            `json:"driver"`
	Options map[string]string `json:"options"`
}

func (c *Client) Volumes(ctx context.Context) ([]VolumeSummary, error) {
	out, err := c.runTimeout(ctx, 10*time.Second, "volume", "ls", "--format", "{{json .}}")
	if err != nil {
		return nil, err
	}
	vols, err := decodeLines[VolumeSummary](out)
	if err != nil {
		return nil, err
	}
	used, err := c.usedVolumes(ctx)
	if err != nil {
		return nil, err
	}
	for i := range vols {
		vols[i].InUse = used[vols[i].Name]
	}
	return vols, nil
}

// VolumeCount returns the number of volumes without inspecting containers.
func (c *Client) VolumeCount(ctx context.Context) (int, error) {
	out, err := c.runTimeout(ctx, 10*time.Second, "volume", "ls", "-q")
	if err != nil {
		return 0, err
	}
	return len(strings.Fields(out)), nil
}

// usedVolumes returns the names of volumes referenced by any container
// (running or stopped), matching how docker refuses to remove them.
func (c *Client) usedVolumes(ctx context.Context) (map[string]bool, error) {
	used := map[string]bool{}
	out, err := c.runTimeout(ctx, 10*time.Second, "ps", "-aq", "--no-trunc")
	if err != nil {
		return nil, err
	}
	ids := strings.Fields(out)
	if len(ids) == 0 {
		return used, nil
	}
	args := append([]string{"inspect", "--format", "{{json .Mounts}}"}, ids...)
	mountOut, err := c.runTimeout(ctx, 15*time.Second, args...)
	if err != nil {
		return nil, err
	}
	type mount struct {
		Type string `json:"Type"`
		Name string `json:"Name"`
	}
	sc := bufio.NewScanner(strings.NewReader(mountOut))
	sc.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var mounts []mount
		if err := json.Unmarshal([]byte(line), &mounts); err != nil {
			return nil, fmt.Errorf("decode container mounts: %w", err)
		}
		for _, m := range mounts {
			if m.Type == "volume" && m.Name != "" {
				used[m.Name] = true
			}
		}
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	return used, nil
}

type rawVolumeInspect struct {
	Name       string            `json:"Name"`
	Driver     string            `json:"Driver"`
	Mountpoint string            `json:"Mountpoint"`
	CreatedAt  string            `json:"CreatedAt"`
	Scope      string            `json:"Scope"`
	Labels     map[string]string `json:"Labels"`
	Options    map[string]string `json:"Options"`
}

func (c *Client) InspectVolume(ctx context.Context, name string) (*VolumeDetail, error) {
	if !validRef(name) {
		return nil, invalidf("存储卷名不合法")
	}
	out, err := c.Run(ctx, "volume", "inspect", name)
	if err != nil {
		return nil, err
	}
	var raws []rawVolumeInspect
	if err := json.Unmarshal([]byte(out), &raws); err != nil {
		return nil, fmt.Errorf("decode volume inspect: %w", err)
	}
	if len(raws) == 0 {
		return nil, fmt.Errorf("volume inspect returned no data")
	}
	r := raws[0]
	d := &VolumeDetail{
		Name:       r.Name,
		Driver:     r.Driver,
		Mountpoint: r.Mountpoint,
		CreatedAt:  r.CreatedAt,
		Scope:      r.Scope,
		Labels:     r.Labels,
		Options:    r.Options,
	}
	if d.Labels == nil {
		d.Labels = map[string]string{}
	}
	if d.Options == nil {
		d.Options = map[string]string{}
	}
	return d, nil
}

func (c *Client) CreateVolume(ctx context.Context, req CreateVolumeRequest) (*VolumeDetail, error) {
	if !validRef(req.Name) {
		return nil, invalidf("存储卷名不合法")
	}
	args := []string{"volume", "create"}
	if req.Driver != "" {
		if !validRef(req.Driver) {
			return nil, invalidf("驱动名不合法")
		}
		args = append(args, "--driver", req.Driver)
	}
	if len(req.Options) > 0 {
		keys := make([]string, 0, len(req.Options))
		for k := range req.Options {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			if k == "" || strings.ContainsAny(k, "=\x00\n\r") {
				return nil, invalidf("存储卷选项名不合法: %q", k)
			}
			v := req.Options[k]
			if strings.ContainsAny(v, "\x00\n\r") {
				return nil, invalidf("存储卷选项 %s 的值不合法", k)
			}
			args = append(args, "--opt", k+"="+v)
		}
	}
	args = append(args, req.Name)
	if _, err := c.Run(ctx, args...); err != nil {
		return nil, err
	}
	return c.InspectVolume(ctx, req.Name)
}

func (c *Client) RemoveVolume(ctx context.Context, name string) (string, error) {
	if !validRef(name) {
		return "", invalidf("存储卷名不合法")
	}
	return c.Run(ctx, "volume", "rm", name)
}

func (c *Client) PruneVolumes(ctx context.Context, all bool) (string, error) {
	args := []string{"volume", "prune", "-f"}
	if all {
		args = append(args, "-a")
	}
	return c.Run(ctx, args...)
}
