package frontend

import (
	"io/fs"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
)

func TestEmbeddedEntryUsesBuiltCurrentUpdateImage(t *testing.T) {
	data, err := fs.ReadFile(FS(), "index.html")
	if err != nil {
		t.Fatal(err)
	}
	entry := regexp.MustCompile(`src="/assets/([^"]+\.js)"`).FindSubmatch(data)
	if len(entry) != 2 {
		t.Fatalf("index.html has no hashed JavaScript entry: %s", data)
	}
	assets, err := fs.Glob(FS(), "assets/index-*.js")
	if err != nil || len(assets) != 1 || assets[0] != "assets/"+string(entry[1]) {
		t.Fatalf("stale JavaScript bundles remain: %v, entry=%q, err=%v", assets, entry[1], err)
	}
	bundle, err := fs.ReadFile(FS(), assets[0])
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(bundle), "ghcr.io/fjcpc-edu/dockerman:latest") ||
		strings.Contains(string(bundle), "ghcr.io/wjma-git/dockerman:latest") {
		t.Fatalf("entry %s contains the wrong implicit update target", assets[0])
	}
}

func TestFrontendCacheBoundaries(t *testing.T) {
	data, err := fs.ReadFile(FS(), "index.html")
	if err != nil {
		t.Fatal(err)
	}
	entry := regexp.MustCompile(`src="/assets/([^"]+\.js)"`).FindSubmatch(data)
	if len(entry) != 2 {
		t.Fatal("missing JavaScript entry")
	}
	for _, path := range []string{"/", "/assets/" + string(entry[1])} {
		req := httptest.NewRequest("GET", path, nil)
		res := httptest.NewRecorder()
		Handler().ServeHTTP(res, req)
		want := "no-cache"
		if strings.HasPrefix(path, "/assets/") {
			want = "public, max-age=31536000, immutable"
		}
		if res.Code != 200 || res.Header().Get("Cache-Control") != want {
			t.Fatalf("%s: status=%d cache=%q, want %q", path, res.Code, res.Header().Get("Cache-Control"), want)
		}
	}
}
