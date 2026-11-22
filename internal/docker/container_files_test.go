package docker

import "testing"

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
}
