package compose

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestNewRejectsRelative(t *testing.T) {
	if _, err := New("relative/path"); err == nil {
		t.Fatal("New 相对路径应报错")
	}
	root := filepath.Join(t.TempDir(), "compose")
	m, err := New(root)
	if err != nil {
		t.Fatalf("New 绝对路径: %v", err)
	}
	if !filepath.IsAbs(m.Root) {
		t.Fatalf("Root 不是绝对路径: %q", m.Root)
	}
	if info, err := os.Stat(root); err != nil || !info.IsDir() {
		t.Fatalf("New 未创建目录: %v", err)
	}
	if got, err := m.Resolve(""); err != nil || got != m.Root {
		t.Fatalf("Resolve(\"\") = (%q, %v), want (%q, nil)", got, err, m.Root)
	}
}

func TestResolve(t *testing.T) {
	m, err := New(filepath.Join(t.TempDir(), "compose"))
	if err != nil {
		t.Fatal(err)
	}
	bad := []string{
		"../x",
		"..",
		"a/../../b",
		"a/b/../../../c",
		`a\b`,
		`..\x`,
		m.Root,
		filepath.Join(m.Root, "x"), // 绝对路径
	}
	for _, rel := range bad {
		if _, err := m.Resolve(rel); err == nil {
			t.Errorf("Resolve(%q) 应被拒绝", rel)
		}
	}
	got, err := m.Resolve("proj/compose.yaml")
	if err != nil {
		t.Fatalf("Resolve 合法路径: %v", err)
	}
	want := filepath.Join(m.Root, "proj", "compose.yaml")
	if got != want {
		t.Fatalf("Resolve = %q, want %q", got, want)
	}
}

func TestProjectDirAndFileRejectBadNames(t *testing.T) {
	m, err := New(filepath.Join(t.TempDir(), "compose"))
	if err != nil {
		t.Fatal(err)
	}
	for _, n := range []string{"", ".", "..", "a/b", `a\b`} {
		if _, err := m.ProjectDir(n); err == nil {
			t.Errorf("ProjectDir(%q) 应被拒绝", n)
		}
	}
	if _, err := m.ProjectDir("proj"); err != nil {
		t.Errorf("ProjectDir(proj) 应成功: %v", err)
	}
	for _, n := range []string{"", ".", "..", "a/b", `a\b`} {
		if _, err := m.File("proj", n); err == nil {
			t.Errorf("File(proj, %q) 应被拒绝", n)
		}
	}
	if _, err := m.File("../evil", "compose.yaml"); err == nil {
		t.Error("File 项目目录越界应被拒绝")
	}
	// 探测：File 内部用 filepath.Join 拼相对路径，在 Windows 上会被 Resolve 的反斜杠检查拒绝。
	p, ferr := m.File("proj", "compose.yaml")
	t.Logf("PROBE File(proj,compose.yaml) = (%q, %v)", p, ferr)
}

func TestCheckExternalRefs(t *testing.T) {
	root := t.TempDir()
	content := strings.Join([]string{
		"services:",
		"  web:",
		"    image: nginx",
		"    volumes:",
		"      - ../../etc:/x",
		`include: "../shared/x.yml"`,
	}, "\n")
	warns := CheckExternalRefs(root, content)
	joined := strings.Join(warns, "\n")
	if !strings.Contains(joined, "越出项目目录") || !strings.Contains(joined, "../../etc") {
		t.Errorf("相对 bind mount 未被报出: %#v", warns)
	}
	if !strings.Contains(joined, "include 引用上级路径") {
		t.Errorf("带引号 include 未被报出: %#v", warns)
	}
	okContent := "services:\n  web:\n    volumes:\n      - /host/data:/data\n"
	if w := CheckExternalRefs(root, okContent); len(w) != 0 {
		t.Errorf("绝对路径 bind 应放行, got %#v", w)
	}
	// 探测：不带引号的 include 目前依赖 extractQuoted，可能漏报。
	bare := CheckExternalRefs(root, "include: ../shared/x.yml\n")
	t.Logf("PROBE bare include warns = %#v", bare)
	if len(bare) == 0 {
		t.Logf("KNOWN GAP: 裸 include: ../shared/x.yml 未被报出（internal/compose/paths.go:109-117 extractQuoted 只取引号内容）")
	}
}
