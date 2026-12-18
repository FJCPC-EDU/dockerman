package compose

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"dockerman/internal/common"
	"dockerman/internal/store"
	"gopkg.in/yaml.v3"
)

const metaKeyPrefix = "compose.meta:"

type Files struct {
	Mains     []string `json:"mains"`
	Overrides []string `json:"overrides"`
	Selected  []string `json:"selected"` // 明确确认的执行文件顺序
	Profile   []string `json:"profile"`
	Project   string   `json:"project"` // 接管已有项目时保留的原项目名
}

type Project struct {
	Dir      string `json:"dir"`
	Path     string `json:"path"`
	Files    Files  `json:"files"`
	Services int    `json:"services"`
	Status   string `json:"status"`
	Issue    string `json:"issue"`
	LastOp   string `json:"last_op"`
	Running  int    `json:"running"`
	Total    int    `json:"total"`
}

type ManagerStore struct {
	*Manager
	db *store.DB
	mu sync.Mutex
}

func NewWithStore(root string, db *store.DB) (*ManagerStore, error) {
	m, err := New(root)
	if err != nil {
		return nil, err
	}
	return &ManagerStore{Manager: m, db: db}, nil
}

func (m *ManagerStore) metaKey(dir string) string { return metaKeyPrefix + dir }

// ProjectName follows Compose: an explicit project setting wins, then the
// top-level name in the first selected file, then the directory name.
func (m *ManagerStore) ProjectName(dir string, files Files) string {
	if files.Project != "" {
		return files.Project
	}
	if len(files.Selected) > 0 {
		abs, err := m.ProjectDir(dir)
		if err == nil {
			if b, err := readComposeFile(filepath.Join(abs, files.Selected[0])); err == nil {
				var doc struct {
					Name string `yaml:"name"`
				}
				if yaml.Unmarshal(b, &doc) == nil {
					if name := strings.TrimSpace(doc.Name); name != "" && !strings.Contains(name, "$") {
						return name
					}
				}
			}
		}
	}
	return dir
}

// ForgetProject clears metadata that must not leak into a recreated project.
func (m *ManagerStore) ForgetProject(ctx context.Context, dir string) {
	_ = m.db.SetSetting(ctx, m.metaKey(dir), "")
	_ = m.db.SetSetting(ctx, "compose.last:"+dir, "")
}

func (m *ManagerStore) loadMeta(dir string) Files {
	f := Files{Mains: []string{}, Overrides: []string{}, Selected: []string{}, Profile: []string{}}
	_ = m.db.GetJSON(context.Background(), m.metaKey(dir), &f)
	if f.Profile == nil {
		f.Profile = []string{}
	}
	return f
}

func (m *ManagerStore) saveMeta(dir string, f Files) error {
	return m.db.SetJSON(context.Background(), m.metaKey(dir), f)
}

// Scan lists direct child directories only; a broken project never breaks the list.
func (m *ManagerStore) Scan(ctx context.Context, docker ProjectStatus) ([]Project, error) {
	entries, err := os.ReadDir(m.Root)
	if err != nil {
		return nil, err
	}
	out := []Project{}
	for _, e := range entries {
		if !e.IsDir() || strings.HasPrefix(e.Name(), ".") {
			continue
		}
		p := Project{Dir: e.Name(), Path: filepath.Join(m.Root, e.Name()), Status: "unknown", Files: Files{Mains: []string{}, Overrides: []string{}, Selected: []string{}, Profile: []string{}}}
		func() {
			defer func() {
				if r := recover(); r != nil {
					p.Issue = fmt.Sprint("读取异常：", r)
				}
			}()
			dir, err := m.ProjectDir(e.Name())
			if err != nil {
				p.Issue = err.Error()
				return
			}
			all, err := os.ReadDir(dir)
			if err != nil {
				p.Issue = err.Error()
				return
			}
			names := []string{}
			for _, f := range all {
				if !f.IsDir() {
					names = append(names, f.Name())
				}
			}
			p.Files.Mains, p.Files.Overrides = candidates(names)
			meta := m.loadMeta(e.Name())
			if len(meta.Selected) > 0 {
				p.Files.Selected = append([]string{}, meta.Selected...)
			} else if len(p.Files.Mains) == 1 {
				p.Files.Selected = append(append([]string{}, p.Files.Mains[0]), filterExisting(p.Files.Overrides, names)...)
			}
			p.Files.Profile = meta.Profile
			p.Files.Project = meta.Project
			if len(p.Files.Mains) > 1 && len(p.Files.Selected) == 0 {
				p.Issue = "存在多个候选主文件，请在界面明确选择文件组合"
				p.Status = "needs_selection"
			}
			if p.Status != "needs_selection" {
				if err := validateYAMLFiles(dir, p.Files.Selected); err != nil {
					p.Issue, p.Status = "配置校验失败："+err.Error(), "error"
				} else {
					for _, file := range p.Files.Selected {
						if _, err := m.File(e.Name(), file); err != nil {
							p.Issue, p.Status = err.Error(), "error"
							break
						}
					}
					if p.Status != "error" {
						p.Services = countServices(filepath.Join(dir, p.Files.Selected[0]))
						if warns := CheckExternalRefs(m.Root, firstLines(filepath.Join(dir, p.Files.Selected[0]))); len(warns) > 0 {
							p.Issue = strings.Join(warns, "；")
						}
					}
				}
			}
			// 通过 Compose 标签关联容器；不盲信标签中的路径或名称
			name := m.ProjectName(e.Name(), p.Files)
			if docker != nil {
				st := docker.ProjectStatus(ctx, name)
				p.Running, p.Total = st.Running, st.Total
				if p.Status != "needs_selection" && p.Status != "error" {
					p.Status = st.Status
					if p.Status == "" {
						p.Status = "unknown"
					}
				}
			}
			last, _ := m.db.Setting(ctx, "compose.last:"+e.Name())
			p.LastOp = last
		}()
		out = append(out, p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Dir < out[j].Dir })
	return out, nil
}

type ProjectStatus interface {
	ProjectStatus(ctx context.Context, project string) StatusInfo
}

type StatusInfo struct {
	Running int
	Total   int
	Status  string
}

func candidates(names []string) (mains, overrides []string) {
	set := map[string]bool{}
	for _, n := range names {
		set[n] = true
	}
	for _, n := range mainNames {
		if set[n] {
			mains = append(mains, n)
		}
	}
	for _, n := range overrideNames {
		if set[n] {
			overrides = append(overrides, n)
		}
	}
	if mains == nil {
		mains = []string{}
	}
	if overrides == nil {
		overrides = []string{}
	}
	return
}

func filterExisting(list, names []string) []string {
	set := map[string]bool{}
	for _, n := range names {
		set[n] = true
	}
	out := []string{}
	for _, n := range list {
		if set[n] {
			out = append(out, n)
		}
	}
	return out
}

func countServices(p string) int {
	b, err := readComposeFile(p)
	if err != nil {
		return 0
	}
	var document struct {
		Services map[string]any `yaml:"services"`
	}
	if err := yaml.Unmarshal(b, &document); err != nil {
		return 0
	}
	return len(document.Services)
}

func firstLines(p string) string {
	b, err := readComposeFile(p)
	if err != nil {
		return ""
	}
	lines := strings.Split(string(b), "\n")
	if len(lines) > 200 {
		lines = lines[:200]
	}
	return strings.Join(lines, "\n")
}

func validateYAMLFiles(dir string, files []string) error {
	if len(files) == 0 {
		return errors.New("没有选定 Compose 主文件")
	}
	for _, f := range files {
		b, err := readComposeFile(filepath.Join(dir, f))
		if err != nil {
			return err
		}
		if err := validateYAML(b); err != nil {
			return fmt.Errorf("%s: %w", f, err)
		}
	}
	return nil
}

// Configure persists explicitly confirmed file combination/project/profile settings.
func (m *ManagerStore) Configure(ctx context.Context, dir string, in Files) (Files, error) {
	if _, err := m.ProjectDir(dir); err != nil {
		return Files{}, err
	}
	names := []string{}
	entries, err := os.ReadDir(filepath.Join(m.Root, dir))
	if err != nil {
		return Files{}, err
	}
	for _, e := range entries {
		if !e.IsDir() {
			names = append(names, e.Name())
		}
	}
	if len(in.Selected) == 0 {
		return Files{}, errors.New("必须至少选择一个主文件")
	}
	seen := map[string]bool{}
	for _, f := range in.Selected {
		if !allowedFileName(f) || !contains(names, f) || seen[f] {
			return Files{}, errors.New("文件不存在、重复或不在允许列表")
		}
		if _, err := m.File(dir, f); err != nil {
			return Files{}, err
		}
		seen[f] = true
	}
	if err := validateYAMLFiles(filepath.Join(m.Root, dir), in.Selected); err != nil {
		return Files{}, err
	}
	if in.Project != "" && !validProjectName(in.Project) {
		return Files{}, errors.New("Compose 项目名不合法")
	}
	if in.Profile == nil {
		in.Profile = []string{}
	}
	meta := Files{Mains: []string{}, Overrides: []string{}, Selected: in.Selected, Profile: in.Profile, Project: in.Project}
	if err := m.saveMeta(dir, meta); err != nil {
		return Files{}, err
	}
	m.db.Audit(ctx, "admin", "compose.configure", dir, "success")
	return meta, nil
}

func allowedFileName(n string) bool {
	return contains(mainNames, n) || contains(overrideNames, n)
}

func contains(list []string, s string) bool {
	for _, x := range list {
		if x == s {
			return true
		}
	}
	return false
}

func validProjectName(s string) bool {
	if len(s) < 1 || len(s) > 64 {
		return false
	}
	for _, c := range s {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '_' || c == '-') {
			return false
		}
	}
	return true
}

// Create creates one direct-child project and its primary compose file.
func (m *ManagerStore) Create(ctx context.Context, name, content string) (Project, error) {
	if !validProjectName(name) {
		return Project{}, errors.New("项目目录名不合法：仅允许 1-64 位字母、数字、下划线和连字符")
	}
	if strings.TrimSpace(content) == "" {
		content = "services:\n  app:\n    image: nginx:alpine\n"
	}
	if len(content) > maxFileBytes {
		return Project{}, fmt.Errorf("Compose 文件超过上限（%s）", common.FormatBytes(maxFileBytes))
	}
	if err := validateYAML([]byte(content)); err != nil {
		return Project{}, fmt.Errorf("Compose YAML 无效：%w", err)
	}
	if err := os.Mkdir(filepath.Join(m.Root, name), 0755); err != nil {
		if os.IsExist(err) {
			return Project{}, errors.New("项目目录已存在")
		}
		return Project{}, err
	}
	created := filepath.Join(m.Root, name)
	ok := false
	defer func() {
		if !ok {
			_ = os.RemoveAll(created)
		}
	}()
	file, err := os.OpenFile(filepath.Join(created, "docker-compose.yml"), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0644)
	if err != nil {
		return Project{}, err
	}
	if _, err = file.WriteString(content); err == nil {
		err = file.Sync()
	}
	closeErr := file.Close()
	if err != nil {
		return Project{}, err
	}
	if closeErr != nil {
		return Project{}, closeErr
	}
	ok = true
	files := Files{Mains: []string{"docker-compose.yml"}, Overrides: []string{}, Selected: []string{"docker-compose.yml"}, Profile: []string{}, Project: name}
	if err := m.saveMeta(name, files); err != nil {
		_ = os.RemoveAll(created)
		return Project{}, err
	}
	m.db.Audit(ctx, "admin", "compose.create", name, "success")
	return Project{Dir: name, Path: created, Files: files, Status: "stopped"}, nil
}

// Selection returns the confirmed files or a clear error (never silently guesses).
func (m *ManagerStore) Selection(ctx context.Context, dir string) (Files, string, error) {
	abs, err := m.ProjectDir(dir)
	if err != nil {
		return Files{}, "", err
	}
	meta := m.loadMeta(dir)
	if len(meta.Selected) > 0 {
		for _, file := range meta.Selected {
			if !allowedFileName(file) {
				return Files{}, "", errors.New("已确认的文件组合包含不受支持的文件")
			}
			if _, err := m.File(dir, file); err != nil {
				return Files{}, "", err
			}
		}
		if err := validateYAMLFiles(abs, meta.Selected); err != nil {
			return Files{}, "", fmt.Errorf("已确认的文件组合发生变化，请重新核对：%w", err)
		}
		return meta, abs, nil
	}
	names := listFiles(abs)
	mains, overrides := candidates(names)
	if len(mains) == 0 {
		return Files{}, "", errors.New("项目目录中没有受支持的 Compose 文件，或文件已丢失")
	}
	if len(mains) > 1 {
		return Files{}, "", errors.New("多个候选主文件，必须先明确选择文件组合")
	}
	meta.Selected = append(append([]string{}, mains[0]), overrides...)
	return meta, abs, nil
}

func listFiles(dir string) []string {
	entries, _ := os.ReadDir(dir)
	out := []string{}
	for _, e := range entries {
		if !e.IsDir() {
			out = append(out, e.Name())
		}
	}
	return out
}

func (m *ManagerStore) NoteLastOp(ctx context.Context, dir, op string) {
	_ = m.db.SetSetting(ctx, "compose.last:"+dir, fmt.Sprintf("%s %s", time.Now().Format("2006-01-02 15:04:05"), op))
}

// OptionsJSON is a small helper so callers can persist execution parameters in settings.
func OptionsJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}
