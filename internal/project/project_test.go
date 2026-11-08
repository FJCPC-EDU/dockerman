package project

import (
	"os"
	"path/filepath"
	"testing"
)

func write(t *testing.T, path, body string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil { t.Fatal(err) }
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil { t.Fatal(err) }
}

func TestScanFindsComposeDirectories(t *testing.T) {
	root := t.TempDir()
	write(t, filepath.Join(root, "alpha", "docker-compose.yml"), "services:\n  web:\n    image: nginx\n  db:\n    image: postgres\n")
	write(t, filepath.Join(root, "beta", "compose.yaml"), "services:\n  relay:\n    image: alpine\n")
	// 没有 compose 的目录应被忽略
	write(t, filepath.Join(root, "notaproject", "readme.md"), "hello")
	// 根目录下的散文件忽略
	write(t, filepath.Join(root, "docker-compose.yml"), "services:\n  x:\n    image: y\n")

	m, err := New(root)
	if err != nil { t.Fatal(err) }
	items, err := m.Scan()
	if err != nil { t.Fatal(err) }
	if len(items) != 2 { t.Fatalf("应扫描到 2 个项目,得到 %d: %v", len(items), items) }
	if items[0].Name != "alpha" || items[0].Services != 2 { t.Fatalf("alpha 解析错误: %+v", items[0]) }
	if items[1].Name != "beta" || items[1].Services != 1 { t.Fatalf("beta 解析错误: %+v", items[1]) }
}

func TestServiceCountHandlesCommentsAndIndent(t *testing.T) {
	body := []byte(`# 顶部注释
version: "3"
services:
  # 服务注释
  web:
    image: nginx
    ports:
      - "80:80"
  db:
    image: postgres
volumes:
  data:
`)
	if got := countServices(body); got != 2 { t.Fatalf("应识别 2 个服务,得到 %d", got) }
}

func TestNameTraversalRejected(t *testing.T) {
	root := t.TempDir()
	m, err := New(root)
	if err != nil { t.Fatal(err) }
	for _, bad := range []string{"../evil", "a/b", "a\\b", ".hidden", "", "名字"} {
		if _, err := m.Get(bad); err == nil {
			t.Fatalf("%q 应被拒绝", bad)
		}
	}
	good := "my-project_1"
	if err := m.SaveCompose(good, "services:\n  a:\n    image: b\n"); err != nil {
		t.Fatalf("合法名称被拒绝: %v", err)
	}
	if _, err := os.Stat(filepath.Join(root, good, "compose.yaml")); err != nil {
		t.Fatalf("compose 未写入: %v", err)
	}
}

func TestSaveKeepsExistingComposeFile(t *testing.T) {
	root := t.TempDir()
	write(t, filepath.Join(root, "keep", "docker-compose.yml"), "services:\n  a:\n    image: b\n")
	m, _ := New(root)
	if err := m.SaveCompose("keep", "services:\n  a:\n    image: c\n"); err != nil { t.Fatal(err) }
	// 应覆盖原文件,而不是新建一份 compose.yaml
	if _, err := os.Stat(filepath.Join(root, "keep", "compose.yaml")); err == nil {
		t.Fatal("不应新建第二个 compose 文件")
	}
	got, _ := m.ReadCompose("keep")
	if got == "" { t.Fatal("读取为空") }
}

func TestRemoveOnlyDeletesCompose(t *testing.T) {
	root := t.TempDir()
	write(t, filepath.Join(root, "gone", "compose.yaml"), "services:\n  a:\n    image: b\n")
	write(t, filepath.Join(root, "gone", "data.txt"), "keep me")
	m, _ := New(root)
	if err := m.Remove("gone"); err != nil { t.Fatal(err) }
	if _, err := os.Stat(filepath.Join(root, "gone", "data.txt")); err != nil {
		t.Fatal("用户数据不应被删除")
	}
}