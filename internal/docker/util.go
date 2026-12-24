package docker

import (
	"strconv"
	"strings"
)

// parseBytes converts docker's human-readable sizes ("12.5MiB", "0B", "1.2kB")
// into bytes. Unknown units yield 0.
func parseBytes(s string) float64 {
	s = strings.TrimSpace(s)
	if s == "" || s == "--" {
		return 0
	}
	i := 0
	for i < len(s) && ((s[i] >= '0' && s[i] <= '9') || s[i] == '.' || s[i] == '-') {
		i++
	}
	num, err := strconv.ParseFloat(s[:i], 64)
	if err != nil {
		return 0
	}
	unit := strings.TrimSpace(s[i:])
	var mult float64
	switch unit {
	case "B", "":
		mult = 1
	case "kB", "KB":
		mult = 1e3
	case "KiB":
		mult = 1024
	case "MB":
		mult = 1e6
	case "MiB":
		mult = 1024 * 1024
	case "GB":
		mult = 1e9
	case "GiB":
		mult = 1024 * 1024 * 1024
	case "TB":
		mult = 1e12
	case "TiB":
		mult = 1024 * 1024 * 1024 * 1024
	case "PB":
		mult = 1e15
	case "PiB":
		mult = 1024 * 1024 * 1024 * 1024 * 1024
	default:
		return 0
	}
	return num * mult
}

// parsePair parses docker's "used / limit" format.
func parsePair(s string) (float64, float64) {
	a, b, ok := strings.Cut(s, "/")
	if !ok {
		return parseBytes(s), 0
	}
	return parseBytes(a), parseBytes(b)
}

func parsePercent(s string) float64 {
	v, err := strconv.ParseFloat(strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(s), "%")), 64)
	if err != nil {
		return 0
	}
	return v
}
