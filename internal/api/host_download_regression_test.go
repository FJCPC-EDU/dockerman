package api

import (
	"bytes"
	"dockerman/internal/compose"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type uploadSink struct {
	bytes.Buffer
	closed bool
}

func (s *uploadSink) Close() error { s.closed = true; return nil }

func TestHostUploadLimit(t *testing.T) {
	for _, size := range []int{3, 4, 5} {
		dst := &uploadSink{}
		n, err := copyHostUpload(dst, strings.NewReader(strings.Repeat("x", size)), 4)
		var tooLarge *http.MaxBytesError
		if !dst.closed || n != int64(size) || (size > 4) != errors.As(err, &tooLarge) {
			t.Fatalf("size=%d n=%d err=%v closed=%v", size, n, err, dst.closed)
		}
	}
}

func TestHostDownloadIsAttachment(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "page.html"), []byte("<script>alert(1)</script>"), 0600); err != nil {
		t.Fatal(err)
	}
	s := &Server{compose: &compose.ManagerStore{Manager: &compose.Manager{Root: root}}}
	r := httptest.NewRequest("GET", "/api/host/file?path=page.html", nil)
	w := httptest.NewRecorder()
	s.handleHostFileDownload(w, r)
	if w.Code != 200 || !strings.HasPrefix(w.Header().Get("Content-Disposition"), "attachment;") || w.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("unsafe download: %d %v", w.Code, w.Header())
	}
}
