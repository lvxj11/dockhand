package docker

import (
	"context"
	"encoding/json"
	"fmt"
	"net"
	"strings"
	"time"
)

// --- networks ---

type NetworkSummary struct {
	ID        string `json:"ID"`
	Name      string `json:"Name"`
	Driver    string `json:"Driver"`
	Scope     string `json:"Scope"`
	IPv6      string `json:"IPv6"`
	Internal  string `json:"Internal"`
	Labels    string `json:"Labels"`
	CreatedAt string `json:"CreatedAt"`
}

type NetworkSubnet struct {
	Subnet  string `json:"subnet"`
	Gateway string `json:"gateway"`
}

type NetworkContainer struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	IPv4 string `json:"ipv4"`
	Mac  string `json:"mac"`
}

type NetworkDetail struct {
	ID         string             `json:"id"`
	Name       string             `json:"name"`
	Driver     string             `json:"driver"`
	Scope      string             `json:"scope"`
	EnableIPv6 bool               `json:"enableIpv6"`
	Internal   bool               `json:"internal"`
	Subnets    []NetworkSubnet    `json:"subnets"`
	Options    map[string]string  `json:"options"`
	Labels     map[string]string  `json:"labels"`
	Containers []NetworkContainer `json:"containers"`
}

type CreateNetworkRequest struct {
	Name       string `json:"name"`
	Driver     string `json:"driver"`
	Subnet     string `json:"subnet"`
	EnableIPv6 bool   `json:"enableIpv6"`
	IPv6Subnet string `json:"ipv6Subnet"`
	Internal   bool   `json:"internal"`
	Parent     string `json:"parent"`
}

func (c *Client) Networks(ctx context.Context) ([]NetworkSummary, error) {
	out, err := c.runTimeout(ctx, 10*time.Second, "network", "ls", "--format", "{{json .}}")
	if err != nil {
		return nil, err
	}
	return decodeLines[NetworkSummary](out)
}

// NetworkCount returns the number of networks with minimal output.
func (c *Client) NetworkCount(ctx context.Context) (int, error) {
	out, err := c.runTimeout(ctx, 10*time.Second, "network", "ls", "-q")
	if err != nil {
		return 0, err
	}
	return len(strings.Fields(out)), nil
}

type rawNetworkInspect struct {
	ID         string `json:"Id"`
	Name       string `json:"Name"`
	Driver     string `json:"Driver"`
	Scope      string `json:"Scope"`
	EnableIPv6 bool   `json:"EnableIPv6"`
	Internal   bool   `json:"Internal"`
	IPAM       struct {
		Config []struct {
			Subnet  string `json:"Subnet"`
			Gateway string `json:"Gateway"`
		} `json:"Config"`
	} `json:"IPAM"`
	Options    map[string]string `json:"Options"`
	Labels     map[string]string `json:"Labels"`
	Containers map[string]struct {
		Name        string `json:"Name"`
		IPv4Address string `json:"IPv4Address"`
		MacAddress  string `json:"MacAddress"`
	} `json:"Containers"`
}

func (c *Client) InspectNetwork(ctx context.Context, ref string) (*NetworkDetail, error) {
	if !validRef(ref) {
		return nil, invalidf("网络标识不合法")
	}
	out, err := c.Run(ctx, "network", "inspect", ref)
	if err != nil {
		return nil, err
	}
	var raws []rawNetworkInspect
	if err := json.Unmarshal([]byte(out), &raws); err != nil {
		return nil, fmt.Errorf("decode network inspect: %w", err)
	}
	if len(raws) == 0 {
		return nil, fmt.Errorf("network inspect returned no data")
	}
	r := raws[0]
	d := &NetworkDetail{
		ID:         r.ID,
		Name:       r.Name,
		Driver:     r.Driver,
		Scope:      r.Scope,
		EnableIPv6: r.EnableIPv6,
		Internal:   r.Internal,
		Subnets:    make([]NetworkSubnet, 0, len(r.IPAM.Config)),
		Options:    r.Options,
		Labels:     r.Labels,
		Containers: make([]NetworkContainer, 0, len(r.Containers)),
	}
	if d.Options == nil {
		d.Options = map[string]string{}
	}
	if d.Labels == nil {
		d.Labels = map[string]string{}
	}
	for _, s := range r.IPAM.Config {
		d.Subnets = append(d.Subnets, NetworkSubnet{Subnet: s.Subnet, Gateway: s.Gateway})
	}
	for id, ctr := range r.Containers {
		d.Containers = append(d.Containers, NetworkContainer{
			ID: id, Name: ctr.Name, IPv4: ctr.IPv4Address, Mac: ctr.MacAddress,
		})
	}
	return d, nil
}

func (c *Client) CreateNetwork(ctx context.Context, req CreateNetworkRequest) (string, error) {
	if !validRef(req.Name) {
		return "", invalidf("网络名不合法")
	}
	args := []string{"network", "create"}
	if req.Driver != "" {
		switch req.Driver {
		case "bridge", "overlay", "macvlan", "ipvlan", "none":
			args = append(args, "--driver", req.Driver)
		default:
			return "", invalidf("不支持的驱动: %s", req.Driver)
		}
	}
	if req.Subnet != "" {
		if _, _, err := net.ParseCIDR(req.Subnet); err != nil {
			return "", invalidf("子网格式不合法: %s", req.Subnet)
		}
		args = append(args, "--subnet", req.Subnet)
	}
	if req.EnableIPv6 {
		args = append(args, "--ipv6")
	}
	if req.IPv6Subnet != "" {
		if !req.EnableIPv6 {
			return "", invalidf("配置 IPv6 子网需启用 IPv6")
		}
		ip, _, err := net.ParseCIDR(req.IPv6Subnet)
		if err != nil || ip.To4() != nil {
			return "", invalidf("IPv6 子网格式不合法: %s", req.IPv6Subnet)
		}
		args = append(args, "--subnet", req.IPv6Subnet)
	}
	if req.Internal {
		args = append(args, "--internal")
	}
	if req.Parent != "" {
		if req.Driver != "macvlan" && req.Driver != "ipvlan" {
			return "", invalidf("仅 macvlan/ipvlan 支持绑定网卡")
		}
		if !validRef(req.Parent) {
			return "", invalidf("网卡名不合法: %s", req.Parent)
		}
		args = append(args, "--opt", "parent="+req.Parent)
	}
	args = append(args, req.Name)
	out, err := c.Run(ctx, args...)
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out), nil
}

func (c *Client) RemoveNetwork(ctx context.Context, ref string) (string, error) {
	if !validRef(ref) {
		return "", invalidf("网络标识不合法")
	}
	return c.Run(ctx, "network", "rm", ref)
}

func (c *Client) ConnectNetwork(ctx context.Context, ref, container string) error {
	if !validRef(ref) || !validRef(container) {
		return invalidf("网络或容器标识不合法")
	}
	_, err := c.Run(ctx, "network", "connect", ref, container)
	return err
}

func (c *Client) DisconnectNetwork(ctx context.Context, ref, container string) error {
	if !validRef(ref) || !validRef(container) {
		return invalidf("网络或容器标识不合法")
	}
	_, err := c.Run(ctx, "network", "disconnect", ref, container)
	return err
}

func (c *Client) PruneNetworks(ctx context.Context) (string, error) {
	return c.Run(ctx, "network", "prune", "-f")
}
