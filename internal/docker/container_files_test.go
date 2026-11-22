package docker

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"errors"
	"io"
	"testing"
)

func tarFixture(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	tw := tar.NewWriter(&buf)
	if err := tw.WriteHeader(&tar.Header{Name: "etc/passwd", Mode: 0644, Size: 4}); err != nil {
		t.Fatal(err)
	}
	if _, err := tw.Write([]byte("root")); err != nil {
		t.Fatal(err)
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestContainerArchiveReader(t *testing.T) {
	raw := tarFixture(t)
	gzipped := func() []byte {
		var buf bytes.Buffer
		zw := gzip.NewWriter(&buf)
		if _, err := zw.Write(raw); err != nil {
			t.Fatal(err)
		}
		if err := zw.Close(); err != nil {
			t.Fatal(err)
		}
		return buf.Bytes()
	}()
	for name, body := range map[string][]byte{"tar": raw, "gzip": gzipped} {
		rd, err := containerArchiveReader(bytes.NewReader(body))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		h, err := tar.NewReader(rd).Next()
		if err != nil {
			t.Fatalf("%s next: %v", name, err)
		}
		if h.Name != "etc/passwd" {
			t.Fatalf("%s header = %q", name, h.Name)
		}
		_ = rd.Close()
	}
	if _, err := containerArchiveReader(io.LimitReader(bytes.NewReader(nil), 0)); err != nil {
		t.Fatalf("empty archive should not fail sniffing: %v", err)
	}
}

func TestContainerFilePathHelpers(t *testing.T) {
	cases := map[string]string{"": "/", "etc": "/etc", "/var/../etc": "/etc", "/a//b/": "/a/b"}
	for in, want := range cases {
		if got := containerPath(in); got != want {
			t.Fatalf("containerPath(%q) = %q, want %q", in, got, want)
		}
	}
	if got := shellQuote("a'b"); got != `'a'\''b'` {
		t.Fatalf("shellQuote = %q", got)
	}
	if rel, ok := stripArchivePrefix("root/etc/passwd", "/root"); !ok || rel != "etc/passwd" {
		t.Fatalf("strip prefix = %q, %v", rel, ok)
	}
	if _, ok := stripArchivePrefix("root", "/root"); ok {
		t.Fatal("directory root itself must be skipped")
	}
	if !looksBinary([]byte{0x00, 0x01}) || looksBinary([]byte("plain text")) {
		t.Fatal("binary detection mismatch")
	}
	for raw, want := range map[uint64]string{0040755: "dir", 0120777: "symlink", 0100644: "file", 0010600: "link", 0140000: "other"} {
		if got := containerKindFromMode(raw); got != want {
			t.Fatalf("containerKindFromMode(%o) = %q, want %q", raw, got, want)
		}
	}
	if got := containerFileError(errors.New("request returned Not Found")); got == nil || got.Error() != "目录或文件不存在，请返回上一级刷新" {
		t.Fatalf("not found mapping = %v", got)
	}
}
