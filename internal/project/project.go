// Package project 扫描项目根目录:每个子目录里放一份 compose 文件即视为一个编排项目。
// 目录结构就是唯一真相,不额外维护项目清单。
package project

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

// composeNames 按优先级识别的 compose 文件名。
var composeNames = []string{"compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"}

var validName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)

// Project 是根目录下的一个编排项目。
type Project struct {
	Name        string    `json:"name"`
	Root        string    `json:"root"`
	ComposeFile string    `json:"composeFile"`
	Services    int       `json:"services"`
	UpdatedAt   time.Time `json:"updatedAt"`
	Containers  int       `json:"containers"`
	Running     int       `json:"running"`
	Status      string    `json:"status"`
}

// Manager 绑定一个项目根目录。
type Manager struct {
	Root string
}

// ErrInvalidName 表示项目名不合法(防目录穿越)。
var ErrInvalidName = errors.New("项目名称无效")

func New(root string) (*Manager, error) {
	if strings.TrimSpace(root) == "" {
		return nil, errors.New("项目根目录不能为空")
	}
	abs, err := filepath.Abs(root)
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(abs, 0o755); err != nil {
		return nil, err
	}
	return &Manager{Root: abs}, nil
}

// Scan 列出根目录下所有含 compose 文件的子目录。
func (m *Manager) Scan() ([]Project, error) {
	entries, err := os.ReadDir(m.Root)
	if err != nil {
		return nil, err
	}
	out := make([]Project, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		dir := filepath.Join(m.Root, e.Name())
		file, ok := findCompose(dir)
		if !ok {
			continue
		}
		info, err := os.Stat(file)
		if err != nil {
			continue
		}
		p := Project{Name: e.Name(), Root: m.Root, ComposeFile: file, UpdatedAt: info.ModTime()}
		if b, err := os.ReadFile(file); err == nil {
			p.Services = countServices(b)
		}
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

// Get 返回单个项目。
func (m *Manager) Get(name string) (Project, error) {
	if !validName.MatchString(name) {
		return Project{}, ErrInvalidName
	}
	dir := filepath.Join(m.Root, name)
	file, ok := findCompose(dir)
	if !ok {
		return Project{}, os.ErrNotExist
	}
	info, err := os.Stat(file)
	if err != nil {
		return Project{}, err
	}
	p := Project{Name: name, Root: m.Root, ComposeFile: file, UpdatedAt: info.ModTime()}
	if b, err := os.ReadFile(file); err == nil {
		p.Services = countServices(b)
	}
	return p, nil
}

// ReadCompose 返回 compose 文本。
func (m *Manager) ReadCompose(name string) (string, error) {
	p, err := m.Get(name)
	if err != nil {
		return "", err
	}
	b, err := os.ReadFile(p.ComposeFile)
	return string(b), err
}

// SaveCompose 覆盖写入 compose;文件不存在时创建。
func (m *Manager) SaveCompose(name, content string) error {
	if !validName.MatchString(name) {
		return ErrInvalidName
	}
	if strings.TrimSpace(content) == "" {
		return errors.New("编排内容不能为空")
	}
	dir := filepath.Join(m.Root, name)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	file, ok := findCompose(dir)
	if !ok {
		file = filepath.Join(dir, composeNames[0])
	}
	tmp := file + ".tmp"
	if err := os.WriteFile(tmp, []byte(content), 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, file)
}

// Create 创建项目目录并写入 compose。
func (m *Manager) Create(name, content string) (Project, error) {
	if !validName.MatchString(name) {
		return Project{}, ErrInvalidName
	}
	if _, ok := findCompose(filepath.Join(m.Root, name)); ok {
		return Project{}, fmt.Errorf("项目已存在")
	}
	if err := m.SaveCompose(name, content); err != nil {
		return Project{}, err
	}
	return m.Get(name)
}

// Remove 只删除 compose 文件;目录里还有其他文件时保留目录,避免误删用户数据。
func (m *Manager) Remove(name string) error {
	p, err := m.Get(name)
	if err != nil {
		return err
	}
	dir := filepath.Dir(p.ComposeFile)
	if err := os.Remove(p.ComposeFile); err != nil {
		return err
	}
	if left, err := os.ReadDir(dir); err == nil && len(left) == 0 {
		_ = os.Remove(dir)
	}
	return nil
}

func findCompose(dir string) (string, bool) {
	for _, f := range composeNames {
		path := filepath.Join(dir, f)
		if info, err := os.Stat(path); err == nil && !info.IsDir() {
			return path, true
		}
	}
	return "", false
}

// countServices 解析 services 下的顶层键数量。只做必要的结构识别,不引入 YAML 依赖。
func countServices(b []byte) int {
	lines := strings.Split(string(b), "\n")
	inServices, base := false, -1
	count := 0
	for _, raw := range lines {
		if strings.TrimSpace(raw) == "" || strings.HasPrefix(strings.TrimSpace(raw), "#") {
			continue
		}
		indent := len(raw) - len(strings.TrimLeft(raw, " "))
		text := strings.TrimSpace(raw)
		if !inServices {
			if strings.HasPrefix(text, "services:") {
				inServices = true
				base = indent
			}
			continue
		}
		if indent <= base {
			break
		}
		if indent == base+2 && strings.HasSuffix(text, ":") && !strings.HasPrefix(text, "-") {
			count++
		}
	}
	return count
}