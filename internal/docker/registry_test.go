package docker

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestNormalizeImageReferences(t *testing.T) {
	digest := "sha256:" + strings.Repeat("a", 64)
	for _, tc := range []struct{ input, want string }{
		{"alpine", "docker.io/library/alpine:latest"},
		{"docker.io/alpine:3.20", "docker.io/library/alpine:3.20"},
		{"index.docker.io/library/alpine", "docker.io/library/alpine:latest"},
		{"registry-1.docker.io/alpine", "docker.io/library/alpine:latest"},
		{"GHCR.IO/org/app:Main", "ghcr.io/org/app:Main"},
		{"registry.example:5000/team/app", "registry.example:5000/team/app:latest"},
		{"[::1]:5000/team/app:dev", "[::1]:5000/team/app:dev"},
		{"alpine:latest@" + digest, "docker.io/library/alpine@" + digest},
	} {
		t.Run(tc.input, func(t *testing.T) {
			got, err := normalizeImageReference(tc.input)
			if err != nil || got.ref != tc.want {
				t.Fatalf("got %+v, %v; want %s", got, err, tc.want)
			}
			if got.pinned != strings.Contains(tc.want, "@") {
				t.Fatal("digest pin was lost")
			}
		})
	}
	for _, input := range []string{"", " alpine", "alpine\n", "registry.example:70000/app", "registry.example:0/app", "Org/App", "https://ghcr.io/org/app", "ghcr.io/user:password@host/app", "app?x=1", "app#tag", "app\\x", "sha256:" + strings.Repeat("a", 64), strings.Repeat("a", 64), "app@sha256:abc", "app@sha512:" + strings.Repeat("a", 128), "<none>:<none>"} {
		if _, err := normalizeImageReference(input); err == nil {
			t.Errorf("accepted invalid ref %q", input)
		}
	}
}

func TestRegistrySettingsValidation(t *testing.T) {
	in := RegistrySettings{DockerHubMirrors: []string{"https://MIRROR.example/", "https://mirror.example", "http://localhost:5000/cache"}, NoProxy: " localhost,example.com,10.0.0.0/8 "}
	out, err := normalizeRegistrySettings(in)
	if err != nil || len(out.DockerHubMirrors) != 2 || out.DockerHubMirrors[0] != "https://mirror.example" || out.GHCRMirrors == nil {
		t.Fatalf("unexpected normalized settings %+v %v", out, err)
	}
	in.DockerHubMirrors[0] = "https://changed.example"
	if out.DockerHubMirrors[0] == in.DockerHubMirrors[0] {
		t.Fatal("settings retain caller-owned slice")
	}
	for _, raw := range []string{"ftp://mirror.example", "//mirror.example", "https://user:secret@mirror.example", "https://mirror.example?token=secret", "https://mirror.example?", "https://mirror.example/#x", "https://mirror.example/../x", "https://mirror.example/v2//x", "https://mirror.example/%2e%2e", "https://mirror.example:70000", "https://mirror.example:", " https://mirror.example", "https://bad_host"} {
		if _, err := normalizeRegistrySettings(RegistrySettings{DockerHubMirrors: []string{raw}}); err == nil {
			t.Errorf("accepted invalid mirror %s", raw)
		}
	}
	for _, in := range []RegistrySettings{{ProxyURL: "http://user:password@proxy.example:3128"}, {ProxyURL: "http://proxy.example/path"}, {NoProxy: "host:bad"}, {NoProxy: "10.0.0.0/33"}, {NoProxy: "host\nother"}, {NoProxy: "https://host"}} {
		if _, err := normalizeRegistrySettings(in); err == nil {
			t.Errorf("accepted invalid proxy settings %+v", in)
		}
	}
}

func TestRegistryProxyNoProxy(t *testing.T) {
	rules, err := parseNoProxy("example.com,.internal.test,only.test:8443,10.0.0.0/8,192.0.2.7,[::1]:5000")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		url    string
		bypass bool
	}{
		{"https://example.com", true}, {"https://sub.example.com", true}, {"https://notexample.com", false},
		{"https://internal.test", false}, {"https://sub.internal.test", true},
		{"https://only.test:8443", true}, {"https://only.test", false},
		{"http://10.3.4.5", true}, {"http://11.3.4.5", false}, {"http://192.0.2.7", true},
		{"http://[::1]:5000", true}, {"http://[::1]:5001", false},
	} {
		u, _ := url.Parse(tc.url)
		if got := bypassRegistryProxy(u, rules); got != tc.bypass {
			t.Errorf("%s bypass=%v want %v", tc.url, got, tc.bypass)
		}
	}
	client, err := newRegistryClient(RegistrySettings{ProxyURL: "http://proxy.test:3128", NoProxy: "example.com"})
	if err != nil {
		t.Fatal(err)
	}
	defer client.transport.CloseIdleConnections()
	for _, host := range []string{"example.com", "elsewhere.test"} {
		req, _ := http.NewRequest(http.MethodGet, "https://"+host, nil)
		got, err := client.transport.Proxy(req)
		if err != nil || (got == nil) != (host == "example.com") {
			t.Fatalf("wrong proxy for %s: %v %v", host, got, err)
		}
	}
}

type registryTestImage struct {
	config, manifest []byte
	configID, digest string
}

func makeRegistryTestImage(t *testing.T, platform registryPlatform, marker string) registryTestImage {
	t.Helper()
	config, err := json.Marshal(map[string]any{"os": platform.OS, "architecture": platform.Architecture, "variant": platform.Variant, "config": map[string]string{"marker": marker}})
	if err != nil {
		t.Fatal(err)
	}
	configID := registryDigest(config)
	manifest, err := json.Marshal(registryManifestDocument{SchemaVersion: 2, MediaType: ociManifest, Config: registryDescriptor{MediaType: ociConfig, Digest: configID, Size: int64(len(config))}})
	if err != nil {
		t.Fatal(err)
	}
	return registryTestImage{config: config, manifest: manifest, configID: configID, digest: registryDigest(manifest)}
}

func writeRegistryTestBody(w http.ResponseWriter, mediaType string, body []byte) {
	w.Header().Set("Content-Type", mediaType)
	w.Header().Set("Docker-Content-Digest", registryDigest(body))
	_, _ = w.Write(body)
}

func registryTestRoute(t *testing.T, server *httptest.Server) registryRoute {
	t.Helper()
	u, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	return registryRoute{base: u, repository: "library/alpine", selector: "latest"}
}

func registryTestClient(t *testing.T) *registryClient {
	t.Helper()
	c, err := newRegistryClient(RegistrySettings{})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(c.transport.CloseIdleConnections)
	return c
}

func TestRegistryMultiArchitectureUsesConfigNotListDigest(t *testing.T) {
	platforms := []registryPlatform{{OS: "linux", Architecture: "amd64"}, {OS: "linux", Architecture: "arm64", Variant: "v8"}, {OS: "linux", Architecture: "arm", Variant: "v7"}}
	images := map[string]registryTestImage{}
	doc := registryManifestDocument{SchemaVersion: 2, MediaType: ociIndex}
	for _, platform := range platforms {
		img := makeRegistryTestImage(t, platform, platform.Architecture)
		images[img.digest] = img
		doc.Manifests = append(doc.Manifests, registryDescriptor{MediaType: ociManifest, Digest: img.digest, Size: int64(len(img.manifest)), Platform: platform})
	}
	doc.Manifests = append(doc.Manifests, registryDescriptor{MediaType: ociManifest, Digest: "sha256:" + strings.Repeat("f", 64), Size: 50, Platform: registryPlatform{OS: "unknown", Architecture: "unknown"}})
	index, _ := json.Marshal(doc)
	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		if r.Method != http.MethodGet {
			t.Error("non-GET registry request")
		}
		if strings.HasSuffix(r.URL.Path, "/latest") {
			writeRegistryTestBody(w, ociIndex, index)
			return
		}
		for _, img := range images {
			if strings.HasSuffix(r.URL.Path, "/manifests/"+img.digest) {
				writeRegistryTestBody(w, ociManifest, img.manifest)
				return
			}
			if strings.HasSuffix(r.URL.Path, "/blobs/"+img.configID) {
				writeRegistryTestBody(w, ociConfig, img.config)
				return
			}
		}
		t.Error("unselected platform/unknown request " + r.URL.Path)
		w.WriteHeader(http.StatusNotFound)
	}))
	defer server.Close()
	c := registryTestClient(t)
	for i, arch := range []string{"x86_64", "aarch64", "armv7l"} {
		platform, err := engineRegistryPlatform("linux", arch)
		if err != nil {
			t.Fatal(err)
		}
		got, err := c.resolveRoute(context.Background(), registryTestRoute(t, server), platform)
		want := images[doc.Manifests[i].Digest]
		if err != nil || got.imageID != want.configID || got.manifestDigest != registryDigest(index) || got.imageID == got.manifestDigest {
			t.Fatalf("%s identity=%+v err=%v", arch, got, err)
		}
	}
	if requests.Load() != 9 {
		t.Fatalf("unnecessary platform requests: %d", requests.Load())
	}
}

func TestRegistryIndexWithoutAMD64IsAnExplicitError(t *testing.T) {
	doc := registryManifestDocument{SchemaVersion: 2, MediaType: ociIndex}
	images := map[string]registryTestImage{}
	for _, platform := range []registryPlatform{{OS: "linux", Architecture: "arm64", Variant: "v8"}, {OS: "linux", Architecture: "arm", Variant: "v7"}} {
		img := makeRegistryTestImage(t, platform, platform.Architecture)
		images[img.digest] = img
		doc.Manifests = append(doc.Manifests, registryDescriptor{MediaType: ociManifest, Digest: img.digest, Size: int64(len(img.manifest)), Platform: platform})
	}
	doc.Manifests = append(doc.Manifests, registryDescriptor{MediaType: ociManifest, Digest: "sha256:" + strings.Repeat("f", 64), Size: 50, Platform: registryPlatform{OS: "unknown", Architecture: "unknown"}})
	index, _ := json.Marshal(doc)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/latest") {
			writeRegistryTestBody(w, ociIndex, index)
			return
		}
		for _, img := range images {
			if strings.HasSuffix(r.URL.Path, "/manifests/"+img.digest) {
				writeRegistryTestBody(w, ociManifest, img.manifest)
				return
			}
			if strings.HasSuffix(r.URL.Path, "/blobs/"+img.configID) {
				writeRegistryTestBody(w, ociConfig, img.config)
				return
			}
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer server.Close()
	c := registryTestClient(t)
	platform, err := engineRegistryPlatform("linux", "x86_64")
	if err != nil {
		t.Fatal(err)
	}
	got, err := c.resolveRoute(context.Background(), registryTestRoute(t, server), platform)
	if err == nil || !strings.Contains(err.Error(), "no manifest for Docker Engine platform") {
		t.Fatalf("missing amd64 must be an explicit error, got identity=%+v err=%v", got, err)
	}
	if got.imageID != "" || got.manifestDigest != "" {
		t.Fatalf("partial identity returned on error: %+v", got)
	}
}

func TestRegistryBearerAuthenticationAndPrivateUnknown(t *testing.T) {
	platform, _ := engineRegistryPlatform("linux", "x86_64")
	img := makeRegistryTestImage(t, platform, "auth")
	var tokens atomic.Int32
	var deny atomic.Bool
	token := "private-fixture-token"
	var registryURL string
	realm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tokens.Add(1)
		if r.Header.Get("Authorization") != "" || r.URL.Query().Get("scope") != "repository:library/alpine:pull" || r.URL.Query().Get("service") != "registry,fixture" {
			t.Error("token realm inherited auth or wrong scope/service")
		}
		json.NewEncoder(w).Encode(map[string]string{"access_token": token})
	}))
	defer realm.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+token || deny.Load() {
			w.Header().Set("WWW-Authenticate", fmt.Sprintf(`Basic realm="ignored, Bearer not-a-challenge", Bearer realm="%s",service="registry,fixture",scope="repository:library/alpine:pull"`, realm.URL))
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte("secret-body " + token + registryURL))
			return
		}
		if strings.Contains(r.URL.Path, "/blobs/") {
			writeRegistryTestBody(w, ociConfig, img.config)
		} else {
			writeRegistryTestBody(w, ociManifest, img.manifest)
		}
	}))
	defer server.Close()
	registryURL = server.URL
	c := registryTestClient(t)
	got, err := c.resolveRoute(context.Background(), registryTestRoute(t, server), platform)
	if err != nil || got.imageID != img.configID || tokens.Load() != 1 {
		t.Fatalf("auth failed: %+v %v token requests=%d", got, err, tokens.Load())
	}
	deny.Store(true)
	_, err = c.resolveRoute(context.Background(), registryTestRoute(t, server), platform)
	if err == nil || !strings.Contains(err.Error(), "private registry") || strings.Contains(err.Error(), token) || strings.Contains(err.Error(), server.URL) {
		t.Fatalf("private failure/log leak: %v", err)
	}
	for _, realmURL := range []string{"file:///etc/passwd", "ftp://example.com", "https://user:secret@example.com", "https://example.com/#fragment"} {
		s := registrySession{client: c, route: registryTestRoute(t, server), token: "existing-token"}
		if _, err := s.bearerToken(context.Background(), []string{fmt.Sprintf(`Bearer realm="%s"`, realmURL)}); err == nil {
			t.Errorf("accepted invalid token realm %s", realmURL)
		}
	}
}

func TestRegistryBearerChallengeParsing(t *testing.T) {
	for _, header := range []string{`Bearer realm="https://auth.example/token",service="a,b"`, "bEaReR\trealm=\"https://auth.example/token\",service=\"a,b\"", `Basic realm="Bearer decoy", Bearer realm="https://auth.example/token",service="a,b", Basic realm="other"`} {
		got, err := parseBearerChallenge([]string{header})
		if err != nil || got["realm"] != "https://auth.example/token" || got["service"] != "a,b" {
			t.Fatalf("challenge parse failed: %v %v", got, err)
		}
	}
	for _, header := range []string{`Bearer realm="unterminated`, `Bearer realm="https://auth.example",realm="https://other.example"`, `Basic realm="Bearer fake"`} {
		if _, err := parseBearerChallenge([]string{header}); err == nil {
			t.Fatal("accepted malformed/duplicate Bearer challenge")
		}
	}
}

func TestRegistryBlobRedirectDoesNotLeakBearer(t *testing.T) {
	platform, _ := engineRegistryPlatform("linux", "amd64")
	img := makeRegistryTestImage(t, platform, "redirect")
	var externalCalls atomic.Int32
	external := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		externalCalls.Add(1)
		if r.Header.Get("Authorization") != "" || r.Header.Get("Proxy-Authorization") != "" {
			t.Error("registry token leaked across redirect")
		}
		writeRegistryTestBody(w, ociConfig, img.config)
	}))
	defer external.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer fixture" {
			t.Error("source request lost its local token")
		}
		if strings.Contains(r.URL.Path, "/blobs/") {
			http.Redirect(w, r, external.URL+"/config?signature=fixture-secret", http.StatusTemporaryRedirect)
		} else {
			writeRegistryTestBody(w, ociManifest, img.manifest)
		}
	}))
	defer server.Close()
	s := registrySession{client: registryTestClient(t), route: registryTestRoute(t, server), token: "fixture"}
	got, err := s.manifest(context.Background(), "latest", platform, "", 0, 0)
	if err != nil || got.imageID != img.configID || externalCalls.Load() != 1 {
		t.Fatalf("redirect failed %+v %v", got, err)
	}
}

func TestRegistryRejectsCorruptAndUnsupportedMetadata(t *testing.T) {
	platform, _ := engineRegistryPlatform("linux", "amd64")
	img := makeRegistryTestImage(t, platform, "checks")
	for _, mode := range []string{"header_digest", "config_digest", "config_size", "config_platform", "schema1", "no_digest", "unknown_media", "wrong_platform", "oversize", "private", "rate_limit"} {
		t.Run(mode, func(t *testing.T) {
			testImage := img
			if mode == "config_platform" {
				testImage = makeRegistryTestImage(t, registryPlatform{OS: "windows", Architecture: "amd64"}, "wrong OS")
			}
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if mode == "private" || mode == "rate_limit" {
					code := http.StatusUnauthorized
					if mode == "rate_limit" {
						code = http.StatusTooManyRequests
					}
					w.WriteHeader(code)
					return
				}
				if strings.Contains(r.URL.Path, "/blobs/") {
					body := testImage.config
					if mode == "config_digest" {
						body = []byte(`{"os":"linux","architecture":"amd64","tampered":true}`)
					}
					writeRegistryTestBody(w, ociConfig, body)
					return
				}
				body := testImage.manifest
				var doc registryManifestDocument
				json.Unmarshal(body, &doc)
				switch mode {
				case "config_size":
					doc.Config.Size++
				case "schema1":
					doc.SchemaVersion = 1
				case "unknown_media":
					doc.MediaType = "application/unknown"
				case "wrong_platform":
					doc.MediaType, doc.Config = ociIndex, registryDescriptor{}
					doc.Manifests = []registryDescriptor{{MediaType: ociManifest, Digest: img.digest, Size: int64(len(img.manifest)), Platform: registryPlatform{OS: "linux", Architecture: "arm64"}}}
				case "oversize":
					w.Header().Set("Content-Length", fmt.Sprint(registryBodyLimit+1))
					w.WriteHeader(http.StatusOK)
					return
				}
				body, _ = json.Marshal(doc)
				w.Header().Set("Content-Type", doc.MediaType)
				if mode != "no_digest" {
					digest := registryDigest(body)
					if mode == "header_digest" {
						digest = "sha256:" + strings.Repeat("f", 64)
					}
					w.Header().Set("Docker-Content-Digest", digest)
				}
				_, _ = w.Write(body)
			}))
			defer server.Close()
			got, err := registryTestClient(t).resolveRoute(context.Background(), registryTestRoute(t, server), platform)
			if err == nil {
				t.Fatalf("metadata failure became a current image: %+v", got)
			}
			if mode == "config_platform" && !strings.Contains(err.Error(), "platform differs") {
				t.Fatalf("platform test failed before reading verified config: %v", err)
			}
		})
	}
}

func TestRegistryChildManifestDigestAndCancellation(t *testing.T) {
	platform, _ := engineRegistryPlatform("linux", "amd64")
	img := makeRegistryTestImage(t, platform, "child")
	wrongDigest := "sha256:" + strings.Repeat("e", 64)
	index, _ := json.Marshal(registryManifestDocument{SchemaVersion: 2, MediaType: dockerIndex, Manifests: []registryDescriptor{{MediaType: ociManifest, Digest: wrongDigest, Size: int64(len(img.manifest)), Platform: platform}}})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/latest") {
			writeRegistryTestBody(w, dockerIndex, index)
		} else {
			writeRegistryTestBody(w, ociManifest, img.manifest)
		}
	}))
	defer server.Close()
	if _, err := registryTestClient(t).resolveRoute(context.Background(), registryTestRoute(t, server), platform); err == nil || !strings.Contains(err.Error(), "descriptor mismatch") {
		t.Fatalf("corrupt child accepted: %v", err)
	}
	entered := make(chan struct{})
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		close(entered)
		<-r.Context().Done()
	}))
	defer slow.Close()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	c := registryTestClient(t)
	go func() { _, err := c.resolveRoute(ctx, registryTestRoute(t, slow), platform); done <- err }()
	<-entered
	cancel()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("canceled registry call succeeded")
		}
	case <-time.After(time.Second):
		t.Fatal("registry did not honor cancellation")
	}
}

func TestRegistryARMIndexMaySupplyOptionalConfigVariant(t *testing.T) {
	platform, _ := engineRegistryPlatform("linux", "armv7l")
	img := makeRegistryTestImage(t, registryPlatform{OS: "linux", Architecture: "arm"}, "optional variant")
	index, _ := json.Marshal(registryManifestDocument{SchemaVersion: 2, MediaType: ociIndex, Manifests: []registryDescriptor{{MediaType: ociManifest, Digest: img.digest, Size: int64(len(img.manifest)), Platform: platform}}})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/latest"):
			writeRegistryTestBody(w, ociIndex, index)
		case strings.Contains(r.URL.Path, "/manifests/"):
			writeRegistryTestBody(w, ociManifest, img.manifest)
		default:
			writeRegistryTestBody(w, ociConfig, img.config)
		}
	}))
	defer server.Close()
	got, err := registryTestClient(t).resolveRoute(context.Background(), registryTestRoute(t, server), platform)
	if err != nil || got.imageID != img.configID {
		t.Fatalf("index-selected ARM variant was discarded: %+v %v", got, err)
	}
}

func TestRegistryTLSCertificatesAndRedaction(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) }))
	defer server.Close()
	platform, _ := engineRegistryPlatform("linux", "amd64")
	if _, err := registryTestClient(t).resolveRoute(context.Background(), registryTestRoute(t, server), platform); err == nil {
		t.Fatal("untrusted HTTPS certificate was bypassed")
	}
	got := redactRegistryMessage(`request https://user:password@host/path?signature=secret Bearer abc.def token=hidden password=hidden`)
	for _, secret := range []string{"user", "password@", "signature=secret", "abc.def", "hidden"} {
		if strings.Contains(got, secret) {
			t.Errorf("error leaked %q: %s", secret, got)
		}
	}
}
