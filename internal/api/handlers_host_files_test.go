package api

import (
	"os"
	"path/filepath"
	"testing"
)

func TestResolveHostPathBoundary(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "inside"), 0755); err != nil {
		t.Fatal(err)
	}
	got, err := resolveHostPath(root, "inside/file.txt")
	if err != nil {
		t.Fatal(err)
	}
	expectedDir, err := filepath.EvalSymlinks(filepath.Join(root, "inside"))
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(got) != expectedDir {
		t.Fatalf("resolved path escaped: %s", got)
	}
	for _, p := range []string{"../outside", "../../etc/passwd"} {
		if _, err := resolveHostPath(root, p); err == nil {
			t.Fatalf("accepted traversal %q", p)
		}
	}
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(root, "escape")); err == nil {
		if _, err := resolveHostPath(root, "escape/secret"); err == nil {
			t.Fatal("accepted symlink escape")
		}
	}
}
