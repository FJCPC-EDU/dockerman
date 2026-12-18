package compose

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"dockerman/internal/store"
)

func newProjectStore(t *testing.T) (*ManagerStore, string) {
	t.Helper()
	base := t.TempDir()
	root := filepath.Join(base, "compose")
	db, err := store.Open(filepath.Join(base, "db"))
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	t.Cleanup(func() { _ = db.Close() })
	ms, err := NewWithStore(root, db)
	if err != nil {
		t.Fatalf("NewWithStore: %v", err)
	}
	return ms, root
}

func writeProjectFile(t *testing.T, root, dir, name, content string) {
	t.Helper()
	d := filepath.Join(root, dir)
	if err := os.MkdirAll(d, 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(d, name), []byte(content), 0644); err != nil {
		t.Fatal(err)
	}
}

func TestProjectNameAndForgetProject(t *testing.T) {
	ms, root := newProjectStore(t)
	ctx := context.Background()
	writeProjectFile(t, root, "named", "compose.yaml", "name: declared-name\nservices:\n  web:\n    image: nginx\n")
	writeProjectFile(t, root, "plain", "compose.yaml", "services:\n  web:\n    image: nginx\n")
	cases := []struct {
		dir  string
		in   Files
		want string
	}{
		{"named", Files{Selected: []string{"compose.yaml"}}, "declared-name"},
		{"named", Files{Selected: []string{"compose.yaml"}, Project: "explicit"}, "explicit"},
		{"plain", Files{Selected: []string{"compose.yaml"}}, "plain"},
		{"missing", Files{}, "missing"},
	}
	for _, tc := range cases {
		if got := ms.ProjectName(tc.dir, tc.in); got != tc.want {
			t.Errorf("ProjectName(%q, %+v) = %q, want %q", tc.dir, tc.in, got, tc.want)
		}
	}
	if err := ms.saveMeta("named", Files{Selected: []string{"compose.yaml"}, Project: "explicit"}); err != nil {
		t.Fatal(err)
	}
	_ = ms.db.SetSetting(ctx, "compose.last:named", "2026-01-01 up")
	ms.ForgetProject(ctx, "named")
	if meta := ms.loadMeta("named"); len(meta.Selected) != 0 || meta.Project != "" {
		t.Fatalf("metadata survived deletion: %+v", meta)
	}
	if last, _ := ms.db.Setting(ctx, "compose.last:named"); last != "" {
		t.Fatalf("last operation survived deletion: %q", last)
	}
}

func TestConfigureSelection(t *testing.T) {
	ms, root := newProjectStore(t)
	ctx := context.Background()
	const good = "services:\n  web:\n    image: nginx"
	writeProjectFile(t, root, "proj", "compose.yaml", good)
	writeProjectFile(t, root, "proj", "docker-compose.yml", good)
	writeProjectFile(t, root, "proj", "compose.override.yaml", good)

	if _, _, err := ms.Selection(ctx, "proj"); err == nil || !strings.Contains(err.Error(), "多个候选主文件") {
		t.Fatalf("多个主文件且未确认应报「多个候选主文件」: %v", err)
	}
	got, err := ms.Configure(ctx, "proj", Files{Selected: []string{"compose.yaml", "compose.override.yaml"}, Profile: []string{"prod"}, Project: "my_proj-1"})
	if err != nil {
		t.Fatalf("Configure: %v", err)
	}
	if len(got.Selected) != 2 || got.Selected[0] != "compose.yaml" || got.Selected[1] != "compose.override.yaml" || got.Project != "my_proj-1" || len(got.Profile) != 1 {
		t.Fatalf("Configure 返回 = %+v", got)
	}
	f, abs, err := ms.Selection(ctx, "proj")
	if err != nil {
		t.Fatalf("Configure 后 Selection: %v", err)
	}
	if !filepath.IsAbs(abs) || !strings.HasSuffix(abs, "proj") {
		t.Errorf("Selection 返回路径不是项目绝对路径: %q", abs)
	}
	if len(f.Selected) != 2 || f.Selected[0] != "compose.yaml" || f.Project != "my_proj-1" {
		t.Errorf("Selection 未返回确认组合: %+v", f)
	}

	if _, err := ms.Configure(ctx, "proj", Files{}); err == nil || !strings.Contains(err.Error(), "必须至少选择一个主文件") {
		t.Errorf("空 Selected 应报错: %v", err)
	}
	if _, err := ms.Configure(ctx, "proj", Files{Selected: []string{"missing.yaml"}}); err == nil || !strings.Contains(err.Error(), "文件不存在") {
		t.Errorf("不存在文件应报错: %v", err)
	}
	if _, err := ms.Configure(ctx, "proj", Files{Selected: []string{"compose.yaml"}, Project: "bad.name"}); err == nil || !strings.Contains(err.Error(), "项目名不合法") {
		t.Errorf("非法项目名应报错: %v", err)
	}
}

func TestCreateProject(t *testing.T) {
	ms, root := newProjectStore(t)
	ctx := context.Background()
	p, err := ms.Create(ctx, "new_stack", "services:\n  web:\n    image: nginx:alpine\n")
	if err != nil {
		t.Fatal(err)
	}
	expectedPath, err := filepath.EvalSymlinks(filepath.Join(root, "new_stack"))
	if err != nil {
		t.Fatal(err)
	}
	if p.Dir != "new_stack" || p.Path != expectedPath {
		t.Fatalf("unexpected project: %+v", p)
	}
	if got, err := os.ReadFile(filepath.Join(root, "new_stack", "docker-compose.yml")); err != nil || string(got) != "services:\n  web:\n    image: nginx:alpine\n" {
		t.Fatalf("compose file=%q err=%v", got, err)
	}
	if _, err := ms.Create(ctx, "new_stack", "services: {}\n"); err == nil {
		t.Fatal("existing directory must be rejected")
	}
	if _, err := ms.Create(ctx, "../escape", "services: {}\n"); err == nil {
		t.Fatal("traversal name must be rejected")
	}
	if _, err := ms.Create(ctx, "bad", "services: [\n"); err == nil {
		t.Fatal("invalid YAML must be rejected")
	}
}

func TestSelectionSingleMain(t *testing.T) {
	ms, root := newProjectStore(t)
	ctx := context.Background()
	const good = "services:\n  web:\n    image: nginx"
	writeProjectFile(t, root, "single", "compose.yaml", good)
	writeProjectFile(t, root, "single", "compose.override.yml", good)
	f, _, err := ms.Selection(ctx, "single")
	if err != nil {
		t.Fatalf("单主文件 Selection: %v", err)
	}
	if len(f.Selected) != 2 || f.Selected[0] != "compose.yaml" || f.Selected[1] != "compose.override.yml" {
		t.Fatalf("单主文件应自动带上 override: %+v", f)
	}
	if _, _, err := ms.Selection(ctx, "empty"); err == nil || !strings.Contains(err.Error(), "没有受支持的 Compose 文件") {
		t.Errorf("空目录应报错: %v", err)
	}
}

func TestScanRejectsOversizedComposeFile(t *testing.T) {
	ms, root := newProjectStore(t)
	writeProjectFile(t, root, "oversized", "compose.yaml", "services: {}\n#"+strings.Repeat("x", maxFileBytes))

	projects, err := ms.Scan(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(projects) != 1 || projects[0].Status != "error" || !strings.Contains(projects[0].Issue, "上限") {
		t.Fatalf("oversized Compose file should be reported as an error: %+v", projects)
	}
}

func TestValidProjectName(t *testing.T) {
	valid := []string{"a", "A", "0", "my_proj-1", strings.Repeat("a", 64)}
	for _, s := range valid {
		if !validProjectName(s) {
			t.Errorf("validProjectName(%q) 应为 true", s)
		}
	}
	invalid := []string{"", strings.Repeat("a", 65), "a.b", "a/b", `a\b`, "a b", "中文", "a:b", "a@b"}
	for _, s := range invalid {
		if validProjectName(s) {
			t.Errorf("validProjectName(%q) 应为 false", s)
		}
	}
}

func TestCandidatesAndFilterExisting(t *testing.T) {
	mains, overrides := candidates([]string{"compose.yaml", "compose.override.yaml", "docker-compose.yml", "notes.txt"})
	if len(mains) != 2 || mains[0] != "compose.yaml" || mains[1] != "docker-compose.yml" {
		t.Errorf("candidates mains = %v", mains)
	}
	if len(overrides) != 1 || overrides[0] != "compose.override.yaml" {
		t.Errorf("candidates overrides = %v", overrides)
	}
	if got := filterExisting([]string{"compose.yaml", "gone.yaml", "notes.txt"}, []string{"compose.yaml", "notes.txt"}); len(got) != 2 || got[0] != "compose.yaml" || got[1] != "notes.txt" {
		t.Errorf("filterExisting = %v", got)
	}
	if !contains([]string{"a", "b"}, "b") || contains([]string{"a"}, "z") {
		t.Error("contains 行为异常")
	}
}
