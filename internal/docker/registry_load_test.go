package docker

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/docker/docker/client"
)

func TestIsDaemonConnectivityError(t *testing.T) {
	cases := []struct {
		msg  string
		want bool
	}{
		{`Error response from daemon: Get "https://registry-1.docker.io/v2/": context deadline exceeded`, true},
		{`Client.Timeout exceeded while awaiting headers`, true},
		{`dial tcp 1.2.3.4:443: i/o timeout`, true},
		{`lookup registry-1.docker.io: no such host`, true},
		{`connect: connection refused`, true},
		{`net/http: TLS handshake timeout`, true},
		{`manifest unknown: requested tag does not exist`, false},
		{`unauthorized: authentication required`, false},
		{`manifest config verification failed`, false},
		{``, false},
	}
	for _, tc := range cases {
		var err error
		if tc.msg != "" {
			err = errors.New(tc.msg)
		}
		if got := isDaemonConnectivityError(err); got != tc.want {
			t.Errorf("isDaemonConnectivityError(%q) = %v, want %v", tc.msg, got, tc.want)
		}
	}
	if isDaemonConnectivityError(nil) {
		t.Fatal("nil error must not be treated as connectivity error")
	}
}

func TestRegistryPullAndLoadCarriesRemoteIdentityIntoDocker(t *testing.T) {
	platform := registryPlatform{OS: "linux", Architecture: "amd64"}
	img := makeRegistryTestImage(t, platform, "fallback")
	var registryRequests atomic.Int32
	transport := selfUpdateRoundTripper(func(r *http.Request) (*http.Response, error) {
		registryRequests.Add(1)
		w := httptest.NewRecorder()
		switch {
		case r.URL.Path == "/v2/":
			w.WriteHeader(http.StatusOK)
		case strings.HasSuffix(r.URL.Path, "/manifests/latest"):
			writeRegistryTestBody(w, ociManifest, img.manifest)
		case strings.HasSuffix(r.URL.Path, "/blobs/"+img.configID):
			writeRegistryTestBody(w, ociConfig, img.config)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
		resp := w.Result()
		resp.Request = r
		return resp, nil
	})

	const ref = "registry-fixture.invalid/library/alpine:latest"
	var loadedBytes int64
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && strings.HasSuffix(r.URL.Path, "/images/load"):
			if r.URL.Query().Get("quiet") != "1" {
				t.Errorf("ImageLoad quiet = %q, want 1", r.URL.Query().Get("quiet"))
			}
			body, err := io.ReadAll(r.Body)
			if err != nil {
				t.Errorf("read ImageLoad body: %v", err)
			}
			loadedBytes = int64(len(body))
			if loadedBytes == 0 || !strings.Contains(string(body), "fallback") {
				t.Errorf("ImageLoad did not receive the downloaded image tar (bytes=%d)", loadedBytes)
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"stream":"Loaded image"}`))
		case r.Method == http.MethodGet && strings.Contains(r.URL.Path, "/images/"):
			_ = json.NewEncoder(w).Encode(map[string]string{"Id": img.configID})
		default:
			t.Errorf("unexpected Docker API request %s %s", r.Method, r.URL.String())
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer engine.Close()
	dockerClient, err := client.NewClientWithOpts(client.WithHost(engine.URL), client.WithVersion("1.47"))
	if err != nil {
		t.Fatal(err)
	}
	defer dockerClient.Close()

	got, err := registryPullAndLoad(context.Background(), dockerClient, transport, ref, "linux/amd64")
	if err != nil {
		t.Fatalf("registry download + Docker ImageLoad failed: %v", err)
	}
	if got.ID != img.configID || got.ConfigDigest != img.configID || got.ManifestDigest != img.digest {
		t.Fatalf("fallback identity = %+v, want config=%s manifest=%s", got, img.configID, img.digest)
	}
	if registryRequests.Load() == 0 || loadedBytes == 0 {
		t.Fatalf("fallback omitted a stage: registry requests=%d loaded bytes=%d", registryRequests.Load(), loadedBytes)
	}
}
