package compose

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestSaveAndRestoreLeavePreexistingTemporaryPathUntouched(t *testing.T) {
	ms, root := newFileStore(t)
	ctx := context.Background()
	const first = "services:\n  app:\n    image: alpine:3\n"
	const second = "services:\n  app:\n    image: alpine:4\n"
	dst := filepath.Join(root, "proj", "compose.yaml")
	sentinel := dst + ".dockerman-tmp"
	if err := os.WriteFile(sentinel, []byte("unrelated file"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := ms.SaveFile(ctx, "proj", "compose.yaml", first, ""); err != nil {
		t.Fatal(err)
	}
	view, err := ms.ReadFile(ctx, "proj", "compose.yaml", false)
	if err != nil {
		t.Fatal(err)
	}
	backup, err := ms.SaveFile(ctx, "proj", "compose.yaml", second, view.Hash)
	if err != nil {
		t.Fatal(err)
	}
	if err := ms.RestoreBackup(ctx, "proj", backup); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(sentinel)
	if err != nil || string(got) != "unrelated file" {
		t.Fatalf("save/restore altered a preexisting temporary path: %q, %v", got, err)
	}
	restored, err := os.ReadFile(dst)
	if err != nil || string(restored) != first {
		t.Fatalf("restore failed: %q, %v", restored, err)
	}
	leftovers, err := filepath.Glob(filepath.Join(root, "proj", ".dockerman-tmp-*"))
	if err != nil || len(leftovers) != 0 {
		t.Fatalf("temporary files leaked: %v, %v", leftovers, err)
	}
}
