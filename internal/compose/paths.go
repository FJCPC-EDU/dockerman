package compose

import (
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"

	"dockerman/internal/common"
)

var mainNames = []string{"compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"}
var overrideNames = []string{"compose.override.yaml", "compose.override.yml", "docker-compose.override.yaml", "docker-compose.override.yml"}

// Manager owns the host compose root. Its absolute path is the same inside the container.
type Manager struct {
	Root string
}

func New(root string) (*Manager, error) {
	if !filepath.IsAbs(root) {
		return nil, errors.New("Compose 根目录必须是绝对路径")
	}
	abs, err := filepath.Abs(filepath.Clean(root))
	if err != nil {
		return nil, err
	}
	if err := os.MkdirAll(abs, 0755); err != nil {
		return nil, err
	}
	real, err := filepath.EvalSymlinks(abs)
	if err != nil {
		return nil, err
	}
	return &Manager{Root: real}, nil
}

// Resolve rejects traversal and symlink escape by resolving the real target of every component.
func (m *Manager) Resolve(rel string) (abs string, err error) {
	if rel == "" {
		return m.Root, nil
	}
	if filepath.IsAbs(rel) || strings.Contains(rel, "\\") {
		return "", errors.New("只接受根目录内的相对路径")
	}
	clean := filepath.Clean(rel)
	if clean == ".." || strings.HasPrefix(clean, ".."+string(filepath.Separator)) {
		return "", errors.New("路径越界")
	}
	abs = filepath.Join(m.Root, clean)
	// 逐级检查真实目标，符号链接只能指向根内
	cur := m.Root
	for _, part := range strings.Split(clean, string(filepath.Separator)) {
		if part == "" || part == "." {
			continue
		}
		cur = filepath.Join(cur, part)
		real, err := filepath.EvalSymlinks(cur)
		if err == nil {
			cur = real
		} else if !os.IsNotExist(err) {
			return "", err
		}
		if !within(m.Root, cur) {
			return "", errors.New("符号链接或路径越出配置根目录")
		}
	}
	withinRoot := within(m.Root, cur)
	if !withinRoot {
		return "", errors.New("路径越出配置根目录")
	}
	return cur, nil
}

func within(root, target string) bool {
	r := filepath.Clean(root) + string(filepath.Separator)
	t := filepath.Clean(target)
	return t == filepath.Clean(root) || strings.HasPrefix(t, r)
}

func (m *Manager) ProjectDir(name string) (string, error) {
	if name == "" || strings.ContainsAny(name, `/\`) || name == "." || name == ".." {
		return "", errors.New("项目目录名不合法")
	}
	return m.Resolve(name)
}

func (m *Manager) File(project, name string) (string, error) {
	if name == "" || strings.ContainsAny(name, `/\`) || name == "." || name == ".." {
		return "", errors.New("文件名不合法")
	}
	_, err := m.ProjectDir(project)
	if err != nil {
		return "", err
	}
	// path.Join 保持正斜杠；Resolve 在 Windows 上会把正斜杠 clean 成分隔符，且不触发反斜杠拒绝。
	return m.Resolve(path.Join(project, name))
}

// CheckExternalRefs reports obvious out-of-root references in compose/env files.
// Absolute bind sources are allowed: the host daemon resolves them, not this container.
func CheckExternalRefs(root, content string) []string {
	var warns []string
	for _, line := range strings.Split(content, "\n") {
		t := strings.TrimSpace(line)
		if strings.HasPrefix(t, "#") {
			continue
		}
		if i := strings.Index(t, "include:"); i >= 0 {
			refs := extractQuoted(t)
			// 裸值：include: ../shared/x.yml（无引号）
			bare := strings.TrimSpace(strings.Trim(strings.TrimSpace(t[i+len("include:"):]), "- "))
			if bare != "" {
				refs = append(refs, bare)
			}
			seen := map[string]bool{}
			for _, f := range refs {
				f = strings.TrimSpace(strings.Trim(f, "\"'"))
				if f == "" || seen[f] || filepath.IsAbs(f) {
					continue
				}
				seen[f] = true
				if strings.HasPrefix(filepath.Clean(f), "..") {
					warns = append(warns, "include 引用上级路径："+t)
				}
			}
		}
		// 相对 bind mount 源：./data:/x 或 ../../etc:/x
		if i := strings.Index(line, ":"); i > 0 {
			src := strings.TrimSpace(strings.Trim(strings.TrimSpace(line[:i]), "- \"'"))
			if strings.HasPrefix(src, "../") || src == ".." {
				warns = append(warns, fmt.Sprintf("相对 bind mount 越出项目目录：%s", common.Redact(strings.TrimSpace(line))))
			}
		}
	}
	return warns
}

func extractQuoted(s string) []string {
	var out []string
	for _, q := range []byte{'"', '\''} {
		for {
			i := strings.IndexByte(s, q)
			if i < 0 {
				break
			}
			s = s[i+1:]
			j := strings.IndexByte(s, q)
			if j < 0 {
				break
			}
			out = append(out, s[:j])
			s = s[j+1:]
		}
	}
	return out
}
