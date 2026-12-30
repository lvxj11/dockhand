package docker

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"time"
)

type ServerInfo struct {
	Version       string `json:"version"`
	OS            string `json:"os"`
	Kernel        string `json:"kernel"`
	CPUs          int    `json:"cpus"`
	MemTotal      int64  `json:"memTotal"`
	Name          string `json:"name"`
	Driver        string `json:"driver"`
	DockerRootDir string `json:"dockerRootDir"`
}

type ContainerCounts struct {
	Total   int `json:"total"`
	Running int `json:"running"`
	Paused  int `json:"paused"`
	Stopped int `json:"stopped"`
}

type Count struct {
	Total int `json:"total"`
}

type DiskUsage struct {
	Type        string `json:"Type"`
	TotalCount  string `json:"TotalCount"`
	Active      string `json:"Active"`
	Size        string `json:"Size"`
	Reclaimable string `json:"Reclaimable"`
}

type Overview struct {
	Server        ServerInfo       `json:"server"`
	Containers    ContainerCounts  `json:"containers"`
	Images        Count            `json:"images"`
	Volumes       Count            `json:"volumes"`
	Networks      Count            `json:"networks"`
	Disk          []DiskUsage      `json:"disk"`
	Stats         []ContainerStats `json:"stats"`
	StatsError    string           `json:"statsError,omitempty"`
	DiskError     string           `json:"diskError,omitempty"`
	VolumesError  string           `json:"volumesError,omitempty"`
	NetworksError string           `json:"networksError,omitempty"`
}

type rawInfo struct {
	ServerVersion     string `json:"ServerVersion"`
	OperatingSystem   string `json:"OperatingSystem"`
	KernelVersion     string `json:"KernelVersion"`
	NCPU              int    `json:"NCPU"`
	MemTotal          int64  `json:"MemTotal"`
	Name              string `json:"Name"`
	Driver            string `json:"Driver"`
	DockerRootDir     string `json:"DockerRootDir"`
	Containers        int    `json:"Containers"`
	ContainersRunning int    `json:"ContainersRunning"`
	ContainersPaused  int    `json:"ContainersPaused"`
	ContainersStopped int    `json:"ContainersStopped"`
	Images            int    `json:"Images"`
}

func (c *Client) Info(ctx context.Context) (ServerInfo, ContainerCounts, int, error) {
	out, err := c.runTimeout(ctx, 10*time.Second, "info", "--format", "{{json .}}")
	if err != nil {
		return ServerInfo{}, ContainerCounts{}, 0, err
	}
	var r rawInfo
	if err := json.Unmarshal([]byte(out), &r); err != nil {
		return ServerInfo{}, ContainerCounts{}, 0, fmt.Errorf("decode info: %w", err)
	}
	info := ServerInfo{
		Version:       r.ServerVersion,
		OS:            r.OperatingSystem,
		Kernel:        r.KernelVersion,
		CPUs:          r.NCPU,
		MemTotal:      r.MemTotal,
		Name:          r.Name,
		Driver:        r.Driver,
		DockerRootDir: r.DockerRootDir,
	}
	counts := ContainerCounts{
		Total:   r.Containers,
		Running: r.ContainersRunning,
		Paused:  r.ContainersPaused,
		Stopped: r.ContainersStopped,
	}
	return info, counts, r.Images, nil
}

func (c *Client) DiskUsage(ctx context.Context) ([]DiskUsage, error) {
	out, err := c.runTimeout(ctx, 10*time.Second, "system", "df", "--format", "{{json .}}")
	if err != nil {
		return nil, err
	}
	return decodeLines[DiskUsage](out)
}

func (c *Client) PruneSystem(ctx context.Context, all, volumes bool) (string, error) {
	args := []string{"system", "prune", "-f"}
	if all {
		args = append(args, "-a")
	}
	if volumes {
		args = append(args, "--volumes")
	}
	return c.runTimeout(ctx, 2*time.Minute, args...)
}

const (
	overviewCacheTTL     = 2 * time.Second
	overviewBuildTimeout = 20 * time.Second
)

// InvalidateOverviewCache drops the cached overview after a mutating request.
// Builds already in flight won't repopulate the cache.
func (c *Client) InvalidateOverviewCache() {
	c.ovMu.Lock()
	c.ovGen++
	c.ovCache = nil
	c.ovCachedAt = time.Time{}
	c.ovErr = nil
	c.ovMu.Unlock()
}

// Overview aggregates info, disk usage, stats and resource counts concurrently.
// Results are cached briefly and concurrent callers share one in-flight fetch.
func (c *Client) Overview(ctx context.Context) (*Overview, error) {
	for {
		c.ovMu.Lock()
		if c.ovCache != nil && time.Since(c.ovCachedAt) < overviewCacheTTL {
			ov := c.ovCache
			c.ovMu.Unlock()
			return ov, nil
		}
		ch := c.ovInflight
		if ch == nil {
			ch = make(chan struct{})
			c.ovInflight = ch
			gen := c.ovGen
			c.ovMu.Unlock()
			go c.runOverviewBuild(ch, gen, ctx)
		} else {
			c.ovMu.Unlock()
		}
		select {
		case <-ch:
			c.ovMu.Lock()
			ov, err := c.ovCache, c.ovErr
			fresh := ov != nil && time.Since(c.ovCachedAt) < overviewCacheTTL
			c.ovMu.Unlock()
			if fresh {
				return ov, nil
			}
			if err != nil {
				return nil, err
			}
			// Cache was invalidated while building; fetch again.
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
}

func (c *Client) runOverviewBuild(ch chan struct{}, gen uint64, ctx context.Context) {
	// Build with a detached context so one caller disconnecting doesn't fail
	// the shared build for other waiting callers.
	buildCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), overviewBuildTimeout)
	defer cancel()
	ov, err := c.buildOverview(buildCtx)

	c.ovMu.Lock()
	if err == nil && c.ovGen == gen {
		c.ovCache = ov
		c.ovCachedAt = time.Now()
	}
	c.ovErr = err
	c.ovInflight = nil
	close(ch)
	c.ovMu.Unlock()
}

func (c *Client) buildOverview(ctx context.Context) (*Overview, error) {
	var (
		wg       sync.WaitGroup
		ov       = &Overview{}
		infoErr  error
		diskErr  error
		statsErr error
		imgCount int
		volCount int
		netCount int
		volErr   error
		netErr   error
	)
	wg.Add(5)
	go func() {
		defer wg.Done()
		ov.Server, ov.Containers, imgCount, infoErr = c.Info(ctx)
	}()
	go func() {
		defer wg.Done()
		ov.Disk, diskErr = c.DiskUsage(ctx)
	}()
	go func() {
		defer wg.Done()
		ov.Stats, statsErr = c.StatsAll(ctx)
	}()
	go func() {
		defer wg.Done()
		volCount, volErr = c.VolumeCount(ctx)
	}()
	go func() {
		defer wg.Done()
		netCount, netErr = c.NetworkCount(ctx)
	}()
	wg.Wait()

	if infoErr != nil {
		return nil, infoErr
	}
	if diskErr != nil {
		ov.Disk = []DiskUsage{}
		ov.DiskError = diskErr.Error()
	}
	if ov.Stats == nil {
		ov.Stats = []ContainerStats{}
	}
	if statsErr != nil {
		ov.StatsError = statsErr.Error()
	}
	if volErr != nil {
		ov.VolumesError = volErr.Error()
	}
	if netErr != nil {
		ov.NetworksError = netErr.Error()
	}
	ov.Images = Count{Total: imgCount}
	ov.Volumes = Count{Total: volCount}
	ov.Networks = Count{Total: netCount}
	return ov, nil
}
