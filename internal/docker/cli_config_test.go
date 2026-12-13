package docker

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

func TestParseDockerCLIConfigHeaders(t *testing.T) {
	cfg, err := parseDockerCLIConfig([]byte(`{
		"auths":{"docker.fnnas.com":{"auth":"hidden"}},
		"HttpHeaders":{"X-Meta-Sign":"signature","X-Meta-Token":"token"}
	}`))
	if err != nil {
		t.Fatalf("valid Docker CLI config was rejected: %v", err)
	}
	want := map[string]string{"X-Meta-Sign": "signature", "X-Meta-Token": "token"}
	if !reflect.DeepEqual(cfg.HTTPHeaders, want) {
		t.Fatalf("headers = %#v, want %#v", cfg.HTTPHeaders, want)
	}
}

func TestDockerConfigDiagAcceptsStringHeadersWithoutLeakingValues(t *testing.T) {
	dir := t.TempDir()
	raw := `{"auths":{"docker.fnnas.com":{"auth":"hidden"}},"HttpHeaders":{"X-Meta-Sign":"signature","X-Meta-Token":"token"}}`
	if err := os.WriteFile(filepath.Join(dir, "config.json"), []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("DOCKER_CONFIG", dir)
	got := dockerConfigDiag()
	if got == "malformed json" {
		t.Fatal("valid string-valued HttpHeaders must not be reported as malformed JSON")
	}
	for _, want := range []string{"X-Meta-Sign", "X-Meta-Token", "docker.fnnas.com"} {
		if !strings.Contains(got, want) {
			t.Errorf("diagnostic %q does not contain %q", got, want)
		}
	}
	for _, secret := range []string{"signature", "token", "hidden"} {
		if strings.Contains(got, secret) {
			t.Errorf("diagnostic leaked %q: %q", secret, got)
		}
	}
}

func TestDockerCLIHTTPHeadersRejectsMalformedConfig(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "config.json"), []byte(`{"HttpHeaders":{"X-Meta-Sign":["wrong-type"]}}`), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("DOCKER_CONFIG", dir)
	if got := dockerCLIHTTPHeaders(); got != nil {
		t.Fatalf("malformed headers = %#v, want nil", got)
	}
}
