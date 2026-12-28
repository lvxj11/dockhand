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
	Listen           string   `toml:"listen"`
	StacksDir        string   `toml:"stacks_dir"`
	AuthUser         string   `toml:"auth_user"`
	AuthPassword     string   `toml:"auth_password"`
	AuthPasswordHash string   `toml:"auth_password_hash"`
	AllowedIPs       []string `toml:"allowed_ips"`
}

func Default() Config {
	return Config{
		Listen:    "0.0.0.0:8080",
		StacksDir: "stacks",
		AuthUser:  "admin",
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
	if strings.HasPrefix(addr, "unix:") {
		if strings.TrimPrefix(addr, "unix:") == "" {
			return "", fmt.Errorf("invalid listen address %q: empty socket path", addr)
		}
		return addr, nil
	}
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

// SaveAuth stores the single-user credentials in the TOML config file,
// preserving other top-level settings and dropping any previous auth fields.
func SaveAuth(path, username, passwordHash string) error {
	var existing []byte
	data, err := os.ReadFile(path)
	if err == nil {
		existing = data
	} else if !os.IsNotExist(err) {
		return err
	}
	lines := strings.Split(string(existing), "\n")
	kept := make([]string, 0, len(lines))
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "auth_user") || strings.HasPrefix(trimmed, "auth_password") {
			key := trimmed
			if i := strings.IndexAny(trimmed, "= \t"); i >= 0 {
				key = trimmed[:i]
			}
			switch key {
			case "auth_user", "auth_password", "auth_password_hash":
				continue
			}
		}
		kept = append(kept, line)
	}
	body := strings.TrimRight(strings.Join(kept, "\n"), "\n")
	authLines := fmt.Sprintf("auth_user = %q\nauth_password_hash = %q\n", username, passwordHash)
	if body == "" {
		body = authLines
	} else {
		body = authLines + body + "\n"
	}
	if err := os.WriteFile(path, []byte(body), 0o600); err != nil {
		return err
	}
	return os.Chmod(path, 0o600)
}
