// Package config loads panel settings from a TOML file. Command-line flags
// take precedence over the file; missing keys fall back to defaults.
package config

import (
	"fmt"
	"net"
	"os"
	"sort"
	"strings"

	"github.com/BurntSushi/toml"
)

type Config struct {
	Listen    string `toml:"listen"`
	StacksDir string `toml:"stacks_dir"`
}

func Default() Config {
	return Config{
		Listen:    "127.0.0.1:8080",
		StacksDir: "stacks",
	}
}

// Load reads path into cfg (preserving defaults for omitted keys). A missing
// file is not an error; it returns found=false so the caller can decide.
func Load(path string, cfg *Config) (found bool, err error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return false, nil
		}
		return false, err
	}
	if _, err := toml.Decode(string(data), cfg); err != nil {
		return true, fmt.Errorf("parse %s: %w", path, err)
	}
	if cfg.Listen == "" {
		return true, fmt.Errorf("%s: listen cannot be empty", path)
	}
	if cfg.StacksDir == "" {
		return true, fmt.Errorf("%s: stacks_dir cannot be empty", path)
	}
	return true, nil
}

// ResolveListen turns a listen address into a bindable host:port. The host
// part may be an IP, a hostname, or a CIDR such as 192.168.56.0/24; for a CIDR
// the local interface address inside that network is used.
func ResolveListen(addr string) (string, error) {
	host, port, err := net.SplitHostPort(addr)
	if err != nil {
		return "", fmt.Errorf("invalid listen address %q: %w", addr, err)
	}
	if !strings.Contains(host, "/") {
		return addr, nil
	}
	_, ipnet, err := net.ParseCIDR(host)
	if err != nil {
		return "", fmt.Errorf("invalid listen subnet %q: %w", host, err)
	}
	ifaces, err := net.Interfaces()
	if err != nil {
		return "", err
	}
	var candidates []string
	for _, iface := range ifaces {
		if iface.Flags&net.FlagUp == 0 || iface.Flags&net.FlagLoopback != 0 {
			continue
		}
		addrs, err := iface.Addrs()
		if err != nil {
			continue
		}
		for _, a := range addrs {
			ip, _, err := net.ParseCIDR(a.String())
			if err != nil {
				continue
			}
			if ipnet.Contains(ip) {
				candidates = append(candidates, ip.String())
			}
		}
	}
	if len(candidates) == 0 {
		return "", fmt.Errorf("no local interface address in subnet %s", host)
	}
	sort.Strings(candidates)
	return net.JoinHostPort(candidates[0], port), nil
}
