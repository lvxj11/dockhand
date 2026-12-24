// Package docker wraps the docker CLI. Every operation maps to an explicit
// argv array — no shell interpolation.
package docker

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"time"
)

// Client runs docker commands using a fixed binary.
type Client struct {
	Bin string
}

func New() *Client { return &Client{Bin: "docker"} }

func (c *Client) bin() string {
	if c.Bin == "" {
		return "docker"
	}
	return c.Bin
}

// ErrInvalid marks caller input that failed validation (HTTP 400).
var ErrInvalid = errors.New("invalid argument")

func invalidf(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, args...))
}

var (
	refRe   = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]*$`)
	imageRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:/@-]*$`)
	repoRe  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.:/-]*$`)
	tagRe   = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$`)
	envRe   = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_.-]*=.*$`)
	ansiRe  = regexp.MustCompile(`\x1b\[[0-9;?]*[ -/]*[@-~]`)
)

// stripANSI removes terminal escape sequences emitted by docker's progress
// and stats renderers when they think the output is a terminal.
func stripANSI(s string) string { return ansiRe.ReplaceAllString(s, "") }

// validRef accepts container/network/volume style identifiers.
func validRef(s string) bool {
	return len(s) > 0 && len(s) <= 128 && refRe.MatchString(s)
}

func validImageRef(s string) bool {
	return len(s) > 0 && len(s) <= 255 && imageRe.MatchString(s)
}

func validImageRepo(s string) bool {
	return len(s) > 0 && len(s) <= 255 && repoRe.MatchString(s)
}

func hasControlChars(s string) bool {
	return strings.ContainsAny(s, "\x00\n\r")
}

// Run executes a docker subcommand and returns stdout. stderr is folded into
// the error message on failure.
func (c *Client) Run(ctx context.Context, args ...string) (string, error) {
	return c.runTimeout(ctx, 30*time.Second, args...)
}

func (c *Client) runTimeout(ctx context.Context, timeout time.Duration, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, c.bin(), args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			return "", err
		}
		return "", fmt.Errorf("%s: %w", msg, err)
	}
	return stdout.String(), nil
}

// RunCombinedStream runs a command and streams combined stdout+stderr lines.
// The line channel closes when the process exits; the terminal error (if any)
// is delivered on errCh (buffered size 1, may be nil without blocking).
func (c *Client) RunCombinedStream(ctx context.Context, args ...string) (<-chan string, <-chan error) {
	out := make(chan string, 64)
	errCh := make(chan error, 1)
	cmd := exec.CommandContext(ctx, c.bin(), args...)
	pr, pw, err := os.Pipe()
	if err != nil {
		errCh <- err
		close(out)
		close(errCh)
		return out, errCh
	}
	cmd.Stdout = pw
	cmd.Stderr = pw
	if err := cmd.Start(); err != nil {
		_ = pw.Close()
		_ = pr.Close()
		errCh <- err
		close(out)
		close(errCh)
		return out, errCh
	}
	// The child holds its own copy of the write end; close ours so the read
	// side sees EOF when the process exits.
	_ = pw.Close()
	go func() {
		defer close(out)
		defer close(errCh)
		defer pr.Close()
		sc := bufio.NewScanner(pr)
		sc.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		for sc.Scan() {
			line := strings.TrimRight(stripANSI(sc.Text()), "\r")
			if strings.TrimSpace(line) == "" {
				continue
			}
			select {
			case out <- line:
			case <-ctx.Done():
				_ = cmd.Wait()
				return
			}
		}
		if err := cmd.Wait(); err != nil && ctx.Err() == nil {
			errCh <- err
		}
	}()
	return out, errCh
}

// Version returns the Docker server version.
func (c *Client) Version(ctx context.Context) (string, error) {
	out, err := c.runTimeout(ctx, 5*time.Second, "version", "--format", "{{.Server.Version}}")
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(out), nil
}

// Events streams `docker events` JSON lines until ctx is cancelled or the
// process exits.
func (c *Client) Events(ctx context.Context) (<-chan string, <-chan error) {
	return c.RunCombinedStream(ctx, "events", "--format", "{{json .}}")
}

// decodeLines decodes newline-delimited JSON objects into []T.
func decodeLines[T any](out string) ([]T, error) {
	items := make([]T, 0)
	sc := bufio.NewScanner(strings.NewReader(out))
	sc.Buffer(make([]byte, 0, 64*1024), 1024*1024)
	for sc.Scan() {
		line := strings.TrimSpace(sc.Text())
		if line == "" {
			continue
		}
		var item T
		if err := json.Unmarshal([]byte(line), &item); err != nil {
			return nil, fmt.Errorf("decode line: %w", err)
		}
		items = append(items, item)
	}
	return items, sc.Err()
}
