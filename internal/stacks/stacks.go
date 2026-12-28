// Package stacks manages docker compose stacks. Discovery uses
// `docker compose ls` so stacks anywhere on the host are visible; the managed
// directory only holds stacks created from the panel (<dir>/<name>/compose.yaml).
package stacks

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"dockhand/internal/docker"
)

var (
	// projectRefRe matches project names reported by `docker compose ls`.
	projectRefRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$`)
	// createNameRe enforces compose project naming rules for new stacks.
	createNameRe = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,62}$`)
	ErrInvalid   = errors.New("invalid argument")
)

const (
	maxComposeSize = 1 << 20 // 1 MiB
	refMarkerName  = ".dockhand-ref"
)

var composeFileCandidates = []string{
	"compose.yaml",
	"compose.yml",
	"docker-compose.yaml",
	"docker-compose.yml",
}

type Service struct {
	Docker *docker.Client
	Dir    string
}

type Summary struct {
	Name        string   `json:"name"`
	Status      string   `json:"status"`
	ConfigFiles []string `json:"configFiles"`
	Dir         string   `json:"dir"`
	Managed     bool     `json:"managed"`
	Referenced  bool     `json:"referenced"`
}

type Container struct {
	Name    string `json:"Name"`
	Service string `json:"Service"`
	State   string `json:"State"`
	Health  string `json:"Health"`
	Status  string `json:"Status"`
	Ports   string `json:"Ports"`
}

func invalidf(format string, args ...any) error {
	return fmt.Errorf("%w: %s", ErrInvalid, fmt.Sprintf(format, args...))
}

func validProjectRef(name string) bool { return projectRefRe.MatchString(name) }

func (s *Service) managedPath(name string) string {
	return filepath.Join(s.Dir, name, "compose.yaml")
}

func (s *Service) isManaged(name string) bool {
	if !createNameRe.MatchString(name) {
		return false
	}
	_, err := os.Stat(s.managedPath(name))
	return err == nil
}

func (s *Service) refDir(name string) string {
	return filepath.Join(s.Dir, name)
}

func (s *Service) refTarget(name string) (string, bool) {
	if !createNameRe.MatchString(name) {
		return "", false
	}
	b, err := os.ReadFile(filepath.Join(s.refDir(name), refMarkerName))
	if err != nil {
		return "", false
	}
	target := strings.TrimSpace(string(b))
	if target == "" || !filepath.IsAbs(target) {
		return "", false
	}
	if fi, err := os.Stat(target); err != nil || !fi.Mode().IsRegular() {
		return "", false
	}
	return target, true
}

func findComposeFile(dir string) (string, error) {
	for _, name := range composeFileCandidates {
		fp := filepath.Join(dir, name)
		if fi, err := os.Stat(fp); err == nil && fi.Mode().IsRegular() {
			return fp, nil
		}
	}
	return "", invalidf("目录中没有找到 compose 文件（%s）", strings.Join(composeFileCandidates, " / "))
}

// project describes how to invoke docker compose for a stack: its name and
// the compose file(s) to pass via -f.
type project struct {
	Name    string
	Files   []string
	Managed bool
	RefDir  string
}

func (p *project) composeArgs(args ...string) []string {
	out := []string{"compose", "-p", p.Name}
	for _, f := range p.Files {
		out = append(out, "-f", f)
	}
	return append(out, args...)
}

type composeLS struct {
	Name        string `json:"Name"`
	Status      string `json:"Status"`
	ConfigFiles string `json:"ConfigFiles"`
}

// composeLS runs `docker compose ls -a --format json`; failures yield an
// empty map so file-based managed stacks still list.
func (s *Service) composeLS(ctx context.Context) map[string]composeLS {
	result := map[string]composeLS{}
	out, err := s.Docker.Run(ctx, "compose", "ls", "-a", "--format", "json")
	if err != nil {
		return result
	}
	var items []composeLS
	if err := json.Unmarshal([]byte(strings.TrimSpace(out)), &items); err != nil {
		return result
	}
	for _, it := range items {
		if it.Name == "" {
			continue
		}
		result[it.Name] = it
	}
	return result
}

func splitConfigFiles(raw string) []string {
	files := make([]string, 0)
	for _, f := range strings.Split(raw, ",") {
		f = strings.TrimSpace(f)
		if f != "" {
			files = append(files, f)
		}
	}
	return files
}

// List returns stacks reported by `docker compose ls`, plus stacks that exist
// in the managed directory but have not been started yet.
func (s *Service) List(ctx context.Context) ([]Summary, error) {
	ls := s.composeLS(ctx)
	byName := make(map[string]Summary)

	// Managed directory stacks (compose.yaml present).
	entries, err := os.ReadDir(s.Dir)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	for _, e := range entries {
		if !e.IsDir() || !createNameRe.MatchString(e.Name()) {
			continue
		}
		fp := s.managedPath(e.Name())
		if _, err := os.Stat(fp); err == nil {
			item := Summary{
				Name:        e.Name(),
				ConfigFiles: []string{fp},
				Dir:         filepath.Join(s.Dir, e.Name()),
				Managed:     true,
			}
			if entry, ok := ls[e.Name()]; ok {
				item.Status = entry.Status
			}
			byName[e.Name()] = item
			continue
		}
		if target, ok := s.refTarget(e.Name()); ok {
			item := Summary{
				Name:        e.Name(),
				ConfigFiles: []string{target},
				Dir:         filepath.Dir(target),
				Managed:     false,
				Referenced:  true,
			}
			if entry, ok := ls[e.Name()]; ok {
				item.Status = entry.Status
			}
			byName[e.Name()] = item
		}
	}

	// Everything else discovered through docker compose ls (any directory).
	for name, entry := range ls {
		if _, exists := byName[name]; exists {
			continue
		}
		if !validProjectRef(name) {
			continue
		}
		files := splitConfigFiles(entry.ConfigFiles)
		dir := ""
		if len(files) > 0 {
			dir = filepath.Dir(files[0])
		}
		byName[name] = Summary{
			Name:        name,
			Status:      entry.Status,
			ConfigFiles: files,
			Dir:         dir,
			Managed:     false,
		}
	}

	list := make([]Summary, 0, len(byName))
	for _, item := range byName {
		list = append(list, item)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].Name < list[j].Name })
	return list, nil
}

// resolve finds the compose project by name: managed directory first, then
// `docker compose ls`.
func (s *Service) resolve(ctx context.Context, name string) (*project, error) {
	if !validProjectRef(name) {
		return nil, invalidf("堆栈名不合法")
	}
	if s.isManaged(name) {
		return &project{Name: name, Files: []string{s.managedPath(name)}, Managed: true}, nil
	}
	if target, ok := s.refTarget(name); ok {
		return &project{Name: name, Files: []string{target}, RefDir: s.refDir(name)}, nil
	}
	entry, ok := s.composeLS(ctx)[name]
	if !ok {
		return nil, invalidf("堆栈 %s 不存在", name)
	}
	return &project{Name: name, Files: splitConfigFiles(entry.ConfigFiles), Managed: false}, nil
}

func checkContent(content string) error {
	if strings.TrimSpace(content) == "" {
		return invalidf("compose 内容不能为空")
	}
	if len(content) > maxComposeSize {
		return invalidf("compose 内容超过 1MB 限制")
	}
	return nil
}

func (s *Service) Create(name, content string) (*Summary, error) {
	if !createNameRe.MatchString(name) {
		return nil, invalidf("堆栈名只能包含小写字母、数字、- 和 _，且以字母或数字开头")
	}
	if err := checkContent(content); err != nil {
		return nil, err
	}
	fp := s.managedPath(name)
	if _, err := os.Stat(fp); err == nil {
		return nil, invalidf("堆栈 %s 已存在", name)
	}
	if err := os.MkdirAll(filepath.Dir(fp), 0o755); err != nil {
		return nil, err
	}
	if err := os.WriteFile(fp, []byte(content), 0o644); err != nil {
		return nil, err
	}
	return &Summary{
		Name:        name,
		Status:      "",
		ConfigFiles: []string{fp},
		Dir:         filepath.Dir(fp),
		Managed:     true,
	}, nil
}

// CreateReference registers an existing directory on the host without copying
// its compose file. Relative paths in the compose file stay relative to that
// directory.
func (s *Service) CreateReference(ctx context.Context, name, dir string) (*Summary, error) {
	if !createNameRe.MatchString(name) {
		return nil, invalidf("堆栈名只能包含小写字母、数字、- 和 _，且以字母或数字开头")
	}
	dir = strings.TrimSpace(dir)
	if dir == "" {
		return nil, invalidf("目录不能为空")
	}
	if !filepath.IsAbs(dir) {
		return nil, invalidf("目录必须是绝对路径")
	}
	dir = filepath.Clean(dir)
	fi, err := os.Stat(dir)
	if err != nil || !fi.IsDir() {
		return nil, invalidf("目录不存在或不是目录: %s", dir)
	}
	target, err := findComposeFile(dir)
	if err != nil {
		return nil, err
	}
	content, err := os.ReadFile(target)
	if err != nil {
		return nil, err
	}
	if err := checkContent(string(content)); err != nil {
		return nil, err
	}
	if _, err := os.Stat(s.refDir(name)); err == nil {
		return nil, invalidf("堆栈 %s 已存在", name)
	}
	if _, ok := s.composeLS(ctx)[name]; ok {
		return nil, invalidf("堆栈 %s 已存在", name)
	}
	refDir := s.refDir(name)
	if err := os.MkdirAll(refDir, 0o755); err != nil {
		return nil, err
	}
	if err := os.WriteFile(filepath.Join(refDir, refMarkerName), []byte(target+"\n"), 0o644); err != nil {
		_ = os.RemoveAll(refDir)
		return nil, err
	}
	return &Summary{
		Name:        name,
		Status:      "",
		ConfigFiles: []string{target},
		Dir:         filepath.Dir(target),
		Managed:     false,
		Referenced:  true,
	}, nil
}

// File returns the compose file content and path (first config file).
func (s *Service) File(ctx context.Context, name string) (content, path string, err error) {
	p, err := s.resolve(ctx, name)
	if err != nil {
		return "", "", err
	}
	if len(p.Files) == 0 {
		return "", "", invalidf("堆栈 %s 没有可读取的 compose 文件", name)
	}
	b, err := os.ReadFile(p.Files[0])
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return "", "", invalidf("compose 文件不存在: %s", p.Files[0])
		}
		return "", "", err
	}
	return string(b), p.Files[0], nil
}

func (s *Service) SaveFile(ctx context.Context, name, content string) error {
	if err := checkContent(content); err != nil {
		return err
	}
	p, err := s.resolve(ctx, name)
	if err != nil {
		return err
	}
	if len(p.Files) == 0 {
		return invalidf("堆栈 %s 没有可保存的 compose 文件", name)
	}
	target := p.Files[0]
	if _, err := os.Stat(target); err != nil {
		return invalidf("compose 文件不存在: %s", target)
	}
	return os.WriteFile(target, []byte(content), 0o644)
}

// Delete runs `docker compose down` (best effort). Managed stacks also have
// their directory removed; external stacks keep their files.
func (s *Service) Delete(ctx context.Context, name string) error {
	p, err := s.resolve(ctx, name)
	if err != nil {
		return err
	}
	_, _ = s.Docker.Run(ctx, p.composeArgs("down")...)
	if p.Managed {
		return os.RemoveAll(filepath.Dir(p.Files[0]))
	}
	if p.RefDir != "" {
		return os.RemoveAll(p.RefDir)
	}
	return nil
}

type rawComposePS struct {
	Name       string          `json:"Name"`
	Service    string          `json:"Service"`
	State      string          `json:"State"`
	Health     string          `json:"Health"`
	Status     string          `json:"Status"`
	Ports      json.RawMessage `json:"Ports"`
	Publishers []struct {
		URL           string `json:"URL"`
		TargetPort    int    `json:"TargetPort"`
		PublishedPort int    `json:"PublishedPort"`
		Protocol      string `json:"Protocol"`
	} `json:"Publishers"`
}

func (r rawComposePS) portsString() string {
	if len(r.Ports) > 0 {
		var s string
		if err := json.Unmarshal(r.Ports, &s); err == nil {
			return s
		}
	}
	parts := make([]string, 0, len(r.Publishers))
	for _, p := range r.Publishers {
		host := p.URL
		if host == "" {
			host = "0.0.0.0"
		}
		parts = append(parts, fmt.Sprintf("%s:%d->%d/%s", host, p.PublishedPort, p.TargetPort, p.Protocol))
	}
	return strings.Join(parts, ", ")
}

func (s *Service) PS(ctx context.Context, name string) ([]Container, error) {
	p, err := s.resolve(ctx, name)
	if err != nil {
		return nil, err
	}
	out, err := s.Docker.Run(ctx, p.composeArgs("ps", "-a", "--format", "json")...)
	if err != nil {
		return nil, err
	}
	trimmed := strings.TrimSpace(out)
	items := make([]Container, 0)
	if trimmed == "" {
		return items, nil
	}
	var raws []rawComposePS
	if strings.HasPrefix(trimmed, "[") {
		if err := json.Unmarshal([]byte(trimmed), &raws); err != nil {
			return nil, fmt.Errorf("decode compose ps: %w", err)
		}
	} else {
		for _, line := range strings.Split(trimmed, "\n") {
			line = strings.TrimSpace(line)
			if line == "" {
				continue
			}
			var r rawComposePS
			if err := json.Unmarshal([]byte(line), &r); err != nil {
				return nil, fmt.Errorf("decode compose ps: %w", err)
			}
			raws = append(raws, r)
		}
	}
	for _, r := range raws {
		items = append(items, Container{
			Name:    r.Name,
			Service: r.Service,
			State:   r.State,
			Health:  r.Health,
			Status:  r.Status,
			Ports:   r.portsString(),
		})
	}
	return items, nil
}

var actionArgs = map[string][]string{
	"up":      {"up", "-d", "--remove-orphans"},
	"down":    {"down"},
	"start":   {"start"},
	"stop":    {"stop"},
	"restart": {"restart"},
	"pause":   {"pause"},
	"unpause": {"unpause"},
	"pull":    {"pull"},
}

// ActionStream streams output of up/down/restart/pull.
func (s *Service) ActionStream(ctx context.Context, name, action string) (<-chan string, <-chan error, error) {
	p, err := s.resolve(ctx, name)
	if err != nil {
		return nil, nil, err
	}
	args, ok := actionArgs[action]
	if !ok {
		return nil, nil, invalidf("不支持的操作: %s", action)
	}
	lines, errCh := s.Docker.RunCombinedStream(ctx, p.composeArgs(args...)...)
	return lines, errCh, nil
}

// Logs streams `docker compose logs -f`.
func (s *Service) Logs(ctx context.Context, name string, tail int) (<-chan string, <-chan error, error) {
	p, err := s.resolve(ctx, name)
	if err != nil {
		return nil, nil, err
	}
	if tail < 0 || tail > 10000 {
		return nil, nil, invalidf("tail 必须在 0-10000 之间")
	}
	lines, errCh := s.Docker.RunCombinedStream(ctx,
		p.composeArgs("logs", "-f", "--no-color", "--tail", strconv.Itoa(tail))...)
	return lines, errCh, nil
}
