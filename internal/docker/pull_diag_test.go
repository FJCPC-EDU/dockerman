package docker

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/docker/docker/api/types/system"
)

func TestErrorHostExtractsRegistryHost(t *testing.T) {
	msg := `Error response from daemon: Get "https://registry-1.docker.io/v2/library/hello-world/manifests/latest": context deadline exceeded`
	if got := errorHost(msg); got != "registry-1.docker.io" {
		t.Fatalf("errorHost = %q, want registry-1.docker.io", got)
	}
	if got := errorHost("no url here"); got != "" {
		t.Fatalf("errorHost without URL = %q, want empty", got)
	}
	msg = `Get "http://a.b.c:5000/v2/": dial tcp`
	if got := errorHost(msg); got != "a.b.c:5000" {
		t.Fatalf("errorHost = %q, want a.b.c:5000", got)
	}
}

func TestHostOnlyStripsSchemeAndPath(t *testing.T) {
	cases := map[string]string{
		"https://index.docker.io/v1/": "index.docker.io",
		"http://a.mirror.example/x":   "a.mirror.example",
		"plain.example":               "plain.example",
		"":                            "",
	}
	for in, want := range cases {
		if got := hostOnly(in); got != want {
			t.Fatalf("hostOnly(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestRegistryMirrorHostsReportsHostnames(t *testing.T) {
	hosts := registryMirrorHosts([]string{"https://a.mirror/", "http://b:5000/path", "", "plain.example"})
	joined := strings.Join(hosts, ",")
	for _, want := range []string{"a.mirror", "b:5000", "plain.example"} {
		if !strings.Contains(joined, want) {
			t.Fatalf("mirror hosts %q missing %q", joined, want)
		}
	}
}

func TestDaemonPullDiagNeverLeaksProxySecrets(t *testing.T) {
	info := system.Info{
		IndexServerAddress: "https://index.docker.io/v1/",
		Architecture:       "x86_64",
		HTTPSProxy:         "http://user:pw-fixture-9@proxy.internal:8080",
	}
	got := daemonPullDiag(info, []string{"https://a.mirror/"})
	if strings.Contains(got, "pw-fixture-9") || strings.Contains(got, "proxy.internal") {
		t.Fatalf("diag leaked proxy credentials: %q", got)
	}
	if !strings.Contains(got, "httpsProxy=true") || !strings.Contains(got, "a.mirror") || !strings.Contains(got, "index.docker.io") {
		t.Fatalf("diag missing expected non-secret facts: %q", got)
	}
}

func TestDockerConfigDiagReportsHeaderKeysNotValues(t *testing.T) {
	dir := t.TempDir()
	cfg := `{
		"auths": {"https://a.mirror.example": {"auth": "SECRET_TOKEN"}},
		"HttpHeaders": {"X-Meta-Sign": ["SECRET_SIGN"]},
		"credsStore": "desktop"
	}`
	if err := os.WriteFile(filepath.Join(dir, "config.json"), []byte(cfg), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("DOCKER_CONFIG", dir)
	got := dockerConfigDiag()
	if strings.Contains(got, "SECRET_TOKEN") || strings.Contains(got, "SECRET_SIGN") {
		t.Fatalf("diag leaked credential material: %q", got)
	}
	for _, want := range []string{"a.mirror.example", "X-Meta-Sign", "desktop"} {
		if !strings.Contains(got, want) {
			t.Fatalf("diag %q missing %q", got, want)
		}
	}
}
