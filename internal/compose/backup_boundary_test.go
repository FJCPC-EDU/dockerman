package compose

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

func TestRestoreRejectsSiblingBackup(t *testing.T) {
	ms, root := newFileStore(t)
	other := filepath.Join(root, ".dockerman-backups", "other")
	if err := os.MkdirAll(other, 0700); err != nil {
		t.Fatal(err)
	}
	name := "compose.yaml.20261210-120000.000.bak"
	if err := os.WriteFile(filepath.Join(other, name), []byte("services:\n  app:\n    image: nginx\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := ms.RestoreBackup(context.Background(), "proj", ".dockerman-backups/proj/../other/"+name); err == nil {
		t.Fatal("restored a sibling project's backup")
	}
}
