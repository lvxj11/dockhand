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
	Server     ServerInfo       `json:"server"`
	Containers ContainerCounts  `json:"containers"`
	Images     Count            `json:"images"`
	Volumes    Count            `json:"volumes"`
	Networks   Count            `json:"networks"`
	Disk       []DiskUsage      `json:"disk"`
	Stats      []ContainerStats `json:"stats"`
	StatsError string           `json:"statsError,omitempty"`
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

// Overview aggregates info, disk usage, stats and resource counts concurrently.
func (c *Client) Overview(ctx context.Context) (*Overview, error) {
	var (
		wg       sync.WaitGroup
		ov       = &Overview{}
		infoErr  error
		diskErr  error
		statsErr error
		imgCount int
		volumes  []VolumeSummary
		networks []NetworkSummary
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
		volumes, volErr = c.Volumes(ctx)
	}()
	go func() {
		defer wg.Done()
		networks, netErr = c.Networks(ctx)
	}()
	wg.Wait()

	if infoErr != nil {
		return nil, infoErr
	}
	_ = volErr
	_ = netErr
	if diskErr != nil {
		ov.Disk = []DiskUsage{}
	}
	if ov.Stats == nil {
		ov.Stats = []ContainerStats{}
	}
	if statsErr != nil {
		ov.StatsError = statsErr.Error()
	}
	ov.Images = Count{Total: imgCount}
	ov.Volumes = Count{Total: len(volumes)}
	ov.Networks = Count{Total: len(networks)}
	return ov, nil
}
