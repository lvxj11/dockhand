package docker

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"net"
	"os/exec"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Container mirrors the fields of `docker ps --format '{{json .}}'`.
type Container struct {
	ID        string `json:"ID"`
	Names     string `json:"Names"`
	Image     string `json:"Image"`
	State     string `json:"State"`
	Status    string `json:"Status"`
	Ports     string `json:"Ports"`
	CreatedAt string `json:"CreatedAt"`
}

// Containers lists all containers, including stopped ones.
func (c *Client) Containers(ctx context.Context) ([]Container, error) {
	out, err := c.runTimeout(ctx, 10*time.Second, "ps", "-a", "--no-trunc", "--format", "{{json .}}")
	if err != nil {
		return nil, err
	}
	return decodeLines[Container](out)
}

type PortInput struct {
	Host      string `json:"host"`
	Container string `json:"container"`
	Protocol  string `json:"protocol,omitempty"`
}

type VolumeInput struct {
	Host      string `json:"host"`
	Container string `json:"container"`
	ReadOnly  bool   `json:"readOnly,omitempty"`
}

type CreateContainerRequest struct {
	Image          string        `json:"image"`
	Name           string        `json:"name"`
	Ports          []PortInput   `json:"ports"`
	Env            []string      `json:"env"`
	Volumes        []VolumeInput `json:"volumes"`
	RestartPolicy  string        `json:"restartPolicy"`
	Network        string        `json:"network"`
	DNS            []string      `json:"dns"`
	NetworkAliases []string      `json:"networkAliases"`
	IPv4           string        `json:"ipv4"`
	IPv6           string        `json:"ipv6"`
	Command        []string      `json:"command"`
}

var restartPolicies = map[string]bool{"": true, "no": true, "on-failure": true, "always": true, "unless-stopped": true}

func validPort(s string) bool {
	n, err := strconv.Atoi(s)
	return err == nil && n >= 1 && n <= 65535
}

// CreateContainer runs `docker run -d` with validated arguments.
func (c *Client) CreateContainer(ctx context.Context, req CreateContainerRequest) (string, error) {
	if !validImageRef(req.Image) {
		return "", invalidf("镜像名不合法")
	}
	if req.Name != "" && !validRef(req.Name) {
		return "", invalidf("容器名不合法")
	}
	if !restartPolicies[req.RestartPolicy] {
		return "", invalidf("重启策略不合法")
	}
	if req.Network != "" && !validRef(req.Network) {
		return "", invalidf("网络名不合法")
	}
	for _, server := range req.DNS {
		if net.ParseIP(server) == nil {
			return "", invalidf("DNS 地址不合法: %q", server)
		}
	}
	userNetwork := req.Network != "" && req.Network != "bridge" && req.Network != "host" && req.Network != "none"
	if len(req.NetworkAliases) > 0 {
		if !userNetwork {
			return "", invalidf("网络别名仅支持自定义网络")
		}
		for _, alias := range req.NetworkAliases {
			if !validRef(alias) {
				return "", invalidf("网络别名不合法: %q", alias)
			}
		}
	}
	if req.IPv4 != "" {
		if !userNetwork {
			return "", invalidf("静态 IPv4 地址仅支持自定义网络")
		}
		if ip := net.ParseIP(req.IPv4); ip == nil || ip.To4() == nil {
			return "", invalidf("静态 IPv4 地址不合法")
		}
	}
	if req.IPv6 != "" {
		if !userNetwork {
			return "", invalidf("静态 IPv6 地址仅支持自定义网络")
		}
		if ip := net.ParseIP(req.IPv6); ip == nil || ip.To4() != nil {
			return "", invalidf("静态 IPv6 地址不合法")
		}
	}
	args := []string{"run", "-d"}
	if req.Name != "" {
		args = append(args, "--name", req.Name)
	}
	for _, p := range req.Ports {
		if !validPort(p.Host) || !validPort(p.Container) {
			return "", invalidf("端口必须在 1-65535 之间")
		}
		proto := p.Protocol
		if proto == "" {
			proto = "tcp"
		}
		if proto != "tcp" && proto != "udp" {
			return "", invalidf("端口协议只能是 tcp 或 udp")
		}
		args = append(args, "-p", fmt.Sprintf("%s:%s/%s", p.Host, p.Container, proto))
	}
	for _, e := range req.Env {
		if hasControlChars(e) || !envRe.MatchString(e) {
			return "", invalidf("环境变量格式应为 KEY=VALUE: %q", e)
		}
		args = append(args, "--env", e)
	}
	for _, v := range req.Volumes {
		if hasControlChars(v.Host) || hasControlChars(v.Container) || strings.Contains(v.Host, ":") || strings.Contains(v.Container, ":") {
			return "", invalidf("挂载路径不合法")
		}
		if !strings.HasPrefix(v.Host, "/") && !validRef(v.Host) {
			return "", invalidf("宿主机路径需为绝对路径或存储卷名: %q", v.Host)
		}
		if !strings.HasPrefix(v.Container, "/") {
			return "", invalidf("容器内路径需为绝对路径: %q", v.Container)
		}
		spec := v.Host + ":" + v.Container
		if v.ReadOnly {
			spec += ":ro"
		}
		args = append(args, "-v", spec)
	}
	if req.RestartPolicy != "" {
		args = append(args, "--restart", req.RestartPolicy)
	}
	if req.Network != "" {
		args = append(args, "--network", req.Network)
	}
	for _, server := range req.DNS {
		args = append(args, "--dns", server)
	}
	for _, alias := range req.NetworkAliases {
		args = append(args, "--network-alias", alias)
	}
	if req.IPv4 != "" {
		args = append(args, "--ip", req.IPv4)
	}
	if req.IPv6 != "" {
		args = append(args, "--ip6", req.IPv6)
	}
	args = append(args, req.Image)
	for _, arg := range req.Command {
		if hasControlChars(arg) {
			return "", invalidf("命令参数包含非法字符")
		}
		args = append(args, arg)
	}
	out, err := c.Run(ctx, args...)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out), nil
}

var containerActions = map[string]bool{
	"start": true, "stop": true, "restart": true,
	"pause": true, "unpause": true, "kill": true,
}

// ContainerAction runs start/stop/restart/pause/unpause/kill.
func (c *Client) ContainerAction(ctx context.Context, ref, action string) (string, error) {
	if !validRef(ref) {
		return "", invalidf("容器标识不合法")
	}
	if !containerActions[action] {
		return "", invalidf("不支持的操作: %s", action)
	}
	return c.Run(ctx, action, ref)
}

// RemoveContainer runs `docker rm [-f]`.
func (c *Client) RemoveContainer(ctx context.Context, ref string, force bool) (string, error) {
	if !validRef(ref) {
		return "", invalidf("容器标识不合法")
	}
	args := []string{"rm"}
	if force {
		args = append(args, "-f")
	}
	args = append(args, ref)
	return c.Run(ctx, args...)
}

// ---- inspect ----

type ContainerState struct {
	Status     string `json:"status"`
	Running    bool   `json:"running"`
	Paused     bool   `json:"paused"`
	Restarting bool   `json:"restarting"`
	StartedAt  string `json:"startedAt"`
	FinishedAt string `json:"finishedAt"`
	ExitCode   int    `json:"exitCode"`
	Pid        int    `json:"pid"`
}

type ContainerConfig struct {
	Image      string            `json:"image"`
	Env        []string          `json:"env"`
	Cmd        []string          `json:"cmd"`
	Entrypoint []string          `json:"entrypoint"`
	WorkingDir string            `json:"workingDir"`
	Labels     map[string]string `json:"labels"`
}

type ContainerMount struct {
	Type        string `json:"type"`
	Source      string `json:"source"`
	Destination string `json:"destination"`
	ReadOnly    bool   `json:"readOnly"`
}

type PortMapping struct {
	HostIP        string `json:"hostIp"`
	HostPort      string `json:"hostPort"`
	ContainerPort string `json:"containerPort"`
	Protocol      string `json:"protocol"`
}

type ContainerNetwork struct {
	Name       string `json:"name"`
	IPAddress  string `json:"ipAddress"`
	Gateway    string `json:"gateway"`
	MacAddress string `json:"macAddress"`
}

type RestartPolicy struct {
	Name              string `json:"name"`
	MaximumRetryCount int    `json:"maximumRetryCount"`
}

type ContainerDetail struct {
	ID            string             `json:"id"`
	Name          string             `json:"name"`
	Created       string             `json:"created"`
	Image         string             `json:"image"`
	State         ContainerState     `json:"state"`
	Config        ContainerConfig    `json:"config"`
	Mounts        []ContainerMount   `json:"mounts"`
	Ports         []PortMapping      `json:"ports"`
	Networks      []ContainerNetwork `json:"networks"`
	RestartPolicy RestartPolicy      `json:"restartPolicy"`
}

type rawContainerInspect struct {
	ID      string `json:"Id"`
	Name    string `json:"Name"`
	Created string `json:"Created"`
	Image   string `json:"Image"`
	State   struct {
		Status     string `json:"Status"`
		Running    bool   `json:"Running"`
		Paused     bool   `json:"Paused"`
		Restarting bool   `json:"Restarting"`
		StartedAt  string `json:"StartedAt"`
		FinishedAt string `json:"FinishedAt"`
		ExitCode   int    `json:"ExitCode"`
		Pid        int    `json:"Pid"`
	} `json:"State"`
	Config struct {
		Image      string            `json:"Image"`
		Env        []string          `json:"Env"`
		Cmd        []string          `json:"Cmd"`
		Entrypoint []string          `json:"Entrypoint"`
		WorkingDir string            `json:"WorkingDir"`
		Labels     map[string]string `json:"Labels"`
	} `json:"Config"`
	Mounts []struct {
		Type        string `json:"Type"`
		Source      string `json:"Source"`
		Destination string `json:"Destination"`
		RW          bool   `json:"RW"`
	} `json:"Mounts"`
	NetworkSettings struct {
		Ports map[string][]struct {
			HostIP   string `json:"HostIp"`
			HostPort string `json:"HostPort"`
		} `json:"Ports"`
		Networks map[string]struct {
			IPAddress  string `json:"IPAddress"`
			Gateway    string `json:"Gateway"`
			MacAddress string `json:"MacAddress"`
		} `json:"Networks"`
	} `json:"NetworkSettings"`
	HostConfig struct {
		RestartPolicy struct {
			Name              string `json:"Name"`
			MaximumRetryCount int    `json:"MaximumRetryCount"`
		} `json:"RestartPolicy"`
	} `json:"HostConfig"`
}

// InspectContainer runs `docker inspect` and maps the result to ContainerDetail.
func (c *Client) InspectContainer(ctx context.Context, ref string) (*ContainerDetail, error) {
	if !validRef(ref) {
		return nil, invalidf("容器标识不合法")
	}
	out, err := c.Run(ctx, "inspect", ref)
	if err != nil {
		return nil, err
	}
	var raws []rawContainerInspect
	if err := json.Unmarshal([]byte(out), &raws); err != nil {
		return nil, fmt.Errorf("decode inspect: %w", err)
	}
	if len(raws) == 0 {
		return nil, fmt.Errorf("inspect returned no data")
	}
	r := raws[0]
	d := &ContainerDetail{
		ID:      r.ID,
		Name:    strings.TrimPrefix(r.Name, "/"),
		Created: r.Created,
		Image:   r.Image,
		State: ContainerState{
			Status:     r.State.Status,
			Running:    r.State.Running,
			Paused:     r.State.Paused,
			Restarting: r.State.Restarting,
			StartedAt:  r.State.StartedAt,
			FinishedAt: r.State.FinishedAt,
			ExitCode:   r.State.ExitCode,
			Pid:        r.State.Pid,
		},
		Config: ContainerConfig{
			Image:      r.Config.Image,
			Env:        nonNil(r.Config.Env),
			Cmd:        nonNil(r.Config.Cmd),
			Entrypoint: nonNil(r.Config.Entrypoint),
			WorkingDir: r.Config.WorkingDir,
			Labels:     r.Config.Labels,
		},
		Mounts:   make([]ContainerMount, 0, len(r.Mounts)),
		Ports:    make([]PortMapping, 0),
		Networks: make([]ContainerNetwork, 0, len(r.NetworkSettings.Networks)),
		RestartPolicy: RestartPolicy{
			Name:              r.HostConfig.RestartPolicy.Name,
			MaximumRetryCount: r.HostConfig.RestartPolicy.MaximumRetryCount,
		},
	}
	if d.Config.Labels == nil {
		d.Config.Labels = map[string]string{}
	}
	for _, m := range r.Mounts {
		d.Mounts = append(d.Mounts, ContainerMount{
			Type: m.Type, Source: m.Source, Destination: m.Destination, ReadOnly: !m.RW,
		})
	}
	for key, bindings := range r.NetworkSettings.Ports {
		port, proto, _ := strings.Cut(key, "/")
		if len(bindings) == 0 {
			d.Ports = append(d.Ports, PortMapping{HostIP: "", HostPort: "", ContainerPort: port, Protocol: proto})
			continue
		}
		for _, b := range bindings {
			d.Ports = append(d.Ports, PortMapping{HostIP: b.HostIP, HostPort: b.HostPort, ContainerPort: port, Protocol: proto})
		}
	}
	for name, n := range r.NetworkSettings.Networks {
		d.Networks = append(d.Networks, ContainerNetwork{
			Name: name, IPAddress: n.IPAddress, Gateway: n.Gateway, MacAddress: n.MacAddress,
		})
	}
	return d, nil
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

// ---- logs ----

type LogLine struct {
	Stream string `json:"stream"`
	Line   string `json:"line"`
}

// ContainerLogs streams `docker logs -f`, keeping stdout and stderr distinct.
func (c *Client) ContainerLogs(ctx context.Context, ref string, tail int, timestamps bool) (<-chan LogLine, <-chan error, error) {
	if !validRef(ref) {
		return nil, nil, invalidf("容器标识不合法")
	}
	if tail < 0 || tail > 10000 {
		return nil, nil, invalidf("tail 必须在 0-10000 之间")
	}
	args := []string{"logs", "-f", "--tail", strconv.Itoa(tail)}
	if timestamps {
		args = append(args, "--timestamps")
	}
	args = append(args, ref)

	out := make(chan LogLine, 128)
	errCh := make(chan error, 1)
	cmd := exec.CommandContext(ctx, c.bin(), args...)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, nil, err
	}
	stderr, err := cmd.StderrPipe()
	if err != nil {
		return nil, nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, nil, err
	}
	go func() {
		defer close(out)
		defer close(errCh)
		var wg sync.WaitGroup
		scan := func(r interface{ Read([]byte) (int, error) }, stream string) {
			defer wg.Done()
			sc := bufio.NewScanner(r)
			sc.Buffer(make([]byte, 0, 64*1024), 1024*1024)
			for sc.Scan() {
				line := strings.TrimRight(stripANSI(sc.Text()), "\r")
				select {
				case out <- LogLine{Stream: stream, Line: line}:
				case <-ctx.Done():
					return
				}
			}
		}
		wg.Add(2)
		go scan(stdout, "stdout")
		go scan(stderr, "stderr")
		wg.Wait()
		if err := cmd.Wait(); err != nil && ctx.Err() == nil {
			errCh <- err
		}
	}()
	return out, errCh, nil
}

// ---- stats ----

type ContainerStats struct {
	ID         string  `json:"id"`
	Name       string  `json:"name"`
	CPUPercent float64 `json:"cpuPercent"`
	MemUsage   float64 `json:"memUsage"`
	MemLimit   float64 `json:"memLimit"`
	MemPercent float64 `json:"memPercent"`
	NetRx      float64 `json:"netRx"`
	NetTx      float64 `json:"netTx"`
	BlockRead  float64 `json:"blockRead"`
	BlockWrite float64 `json:"blockWrite"`
	Pids       int     `json:"pids"`
}

type rawStats struct {
	ID       string `json:"ID"`
	Name     string `json:"Name"`
	CPUPerc  string `json:"CPUPerc"`
	MemUsage string `json:"MemUsage"`
	MemPerc  string `json:"MemPerc"`
	NetIO    string `json:"NetIO"`
	BlockIO  string `json:"BlockIO"`
	PIDs     string `json:"PIDs"`
}

func parseStatsLine(line string) (ContainerStats, error) {
	var r rawStats
	if err := json.Unmarshal([]byte(line), &r); err != nil {
		return ContainerStats{}, fmt.Errorf("decode stats: %w", err)
	}
	return parseStats(r), nil
}

func parseStats(r rawStats) ContainerStats {
	memUsage, memLimit := parsePair(r.MemUsage)
	netRx, netTx := parsePair(r.NetIO)
	blockRead, blockWrite := parsePair(r.BlockIO)
	pids, _ := strconv.Atoi(strings.TrimSpace(r.PIDs))
	return ContainerStats{
		ID:         r.ID,
		Name:       r.Name,
		CPUPercent: parsePercent(r.CPUPerc),
		MemUsage:   memUsage,
		MemLimit:   memLimit,
		MemPercent: parsePercent(r.MemPerc),
		NetRx:      netRx,
		NetTx:      netTx,
		BlockRead:  blockRead,
		BlockWrite: blockWrite,
		Pids:       pids,
	}
}

// StatsAll returns one snapshot of all running containers.
func (c *Client) StatsAll(ctx context.Context) ([]ContainerStats, error) {
	out, err := c.runTimeout(ctx, 15*time.Second, "stats", "--no-stream", "--no-trunc", "--format", "{{json .}}")
	if err != nil {
		return nil, err
	}
	lines, err := decodeLines[rawStats](out)
	if err != nil {
		return nil, err
	}
	stats := make([]ContainerStats, 0, len(lines))
	for _, r := range lines {
		stats = append(stats, parseStats(r))
	}
	return stats, nil
}

// ContainerStatsStream streams `docker stats` samples for one container.
func (c *Client) ContainerStatsStream(ctx context.Context, ref string) (<-chan ContainerStats, <-chan error, error) {
	if !validRef(ref) {
		return nil, nil, invalidf("容器标识不合法")
	}
	lines, errCh := c.RunCombinedStream(ctx, "stats", "--no-trunc", "--format", "{{json .}}", ref)
	out := make(chan ContainerStats, 8)
	go func() {
		defer close(out)
		for line := range lines {
			st, err := parseStatsLine(line)
			if err != nil {
				continue
			}
			select {
			case out <- st:
			case <-ctx.Done():
				return
			}
		}
	}()
	return out, errCh, nil
}
