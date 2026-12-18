package docker

import (
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"reflect"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

func registryProbeFixture(t *testing.T, mediaType string) []byte {
	t.Helper()
	doc := registryManifestDocument{SchemaVersion: 2, MediaType: mediaType}
	configType := ociConfig
	if mediaType == dockerManifest {
		configType = dockerConfig
	}
	doc.Config = registryDescriptor{MediaType: configType, Digest: registryDigest([]byte(`{"os":"linux","architecture":"amd64"}`)), Size: 37}
	if mediaType == ociIndex || mediaType == dockerIndex {
		doc.Manifests = []registryDescriptor{{MediaType: ociManifest, Digest: registryDigest([]byte("child manifest")), Size: 100, Platform: registryPlatform{OS: "linux", Architecture: "amd64"}}}
	}
	body, err := json.Marshal(struct {
		registryManifestDocument
		Layers []registryDescriptor `json:"layers"`
	}{doc, []registryDescriptor{{MediaType: "application/vnd.oci.image.layer.v1.tar", Digest: registryDigest([]byte("layer")), Size: 5}}})
	if err != nil {
		t.Fatal(err)
	}
	return body
}

func assertRegistryProbeHeaders(t *testing.T, r *http.Request) {
	t.Helper()
	if r.Method != http.MethodGet {
		t.Errorf("unexpected method %s", r.Method)
	}
	for _, name := range []string{"Proxy-Authorization", "X-Docker-Fixture", "X-Fnos-Token"} {
		if r.Header.Get(name) != "" {
			t.Errorf("remote request inherited %s", name)
		}
	}
}

func TestRegistryProbeAvailableManifestTypesAndContract(t *testing.T) {
	t.Setenv("DOCKER_CUSTOM_HEADERS", "X-Docker-Fixture=daemon-secret,X-Fnos-Token=host-secret")
	for _, mediaType := range []string{ociIndex, dockerIndex, ociManifest, dockerManifest} {
		t.Run(mediaType, func(t *testing.T) {
			body := registryProbeFixture(t, mediaType)
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				assertRegistryProbeHeaders(t, r)
				if r.Header.Get("Authorization") != "" || !strings.Contains(r.Header.Get("Accept"), ociManifest) {
					t.Error("manifest request was not anonymous or omitted supported Accept")
				}
				if r.URL.Path != "/v2/cache/library/alpine/manifests/latest" {
					t.Errorf("unexpected endpoint %s (probe must not fetch blobs or only /v2/)", r.URL.Path)
					w.WriteHeader(http.StatusNotFound)
					return
				}
				writeRegistryTestBody(w, mediaType, body)
			}))
			defer server.Close()
			results, err := ProbeRegistries(context.Background(), RegistrySettings{}, []RegistryProbeTarget{{Registry: "docker_hub", URL: server.URL + "/cache/"}})
			if err != nil || len(results) != 1 || !results[0].Available || results[0].Status != "available" || results[0].DurationMS < 0 || calls.Load() != 1 {
				t.Fatalf("probe=%+v err=%v calls=%d", results, err, calls.Load())
			}
			if results[0].URL != server.URL+"/cache" || results[0].Registry != "docker_hub" {
				t.Fatalf("normalization/registry lost: %+v", results[0])
			}
			encoded, err := json.Marshal(results[0])
			if err != nil {
				t.Fatal(err)
			}
			var fields map[string]json.RawMessage
			if err := json.Unmarshal(encoded, &fields); err != nil || len(fields) != 6 {
				t.Fatalf("result JSON contract changed: %s %v", encoded, err)
			}
			for _, name := range []string{"registry", "url", "status", "available", "duration_ms", "detail"} {
				if _, ok := fields[name]; !ok {
					t.Errorf("missing JSON field %s", name)
				}
			}
		})
	}
}

func TestRegistryProbeGHCRBearerAndRedirect(t *testing.T) {
	t.Setenv("DOCKER_CUSTOM_HEADERS", "X-Docker-Fixture=daemon-secret")
	body := registryProbeFixture(t, ociIndex)
	var tokens, requests, redirected atomic.Int32
	const token = "anonymous-fixture-token"
	realm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tokens.Add(1)
		assertRegistryProbeHeaders(t, r)
		if r.Header.Get("Authorization") != "" || r.URL.Query().Get("scope") != "repository:fjcpc-edu/dockerman:pull" || r.URL.Query().Get("service") != "ghcr,fixture" {
			t.Error("token request leaked authorization or used the wrong GHCR scope/service")
		}
		_ = json.NewEncoder(w).Encode(map[string]string{"access_token": token})
	}))
	defer realm.Close()
	external := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		redirected.Add(1)
		assertRegistryProbeHeaders(t, r)
		if r.Header.Get("Authorization") != "" {
			t.Error("redirect inherited registry Bearer token")
		}
		writeRegistryTestBody(w, ociIndex, body)
	}))
	defer external.Close()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		assertRegistryProbeHeaders(t, r)
		if r.URL.Path != "/v2/fjcpc-edu/dockerman/manifests/latest" {
			t.Error("GHCR public probe requested the wrong repository or a blob")
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if r.Header.Get("Authorization") == "" {
			w.Header().Set("WWW-Authenticate", fmt.Sprintf(`Bearer realm="%s",service="ghcr,fixture",scope="repository:fjcpc-edu/dockerman:pull"`, realm.URL))
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte("<html>password=remote-secret " + token + "</html>"))
			return
		}
		if r.Header.Get("Authorization") != "Bearer "+token {
			t.Error("unexpected registry token")
		}
		http.Redirect(w, r, external.URL+"/manifest?signature=redirect-secret", http.StatusTemporaryRedirect)
	}))
	defer server.Close()
	results, err := ProbeRegistries(context.Background(), RegistrySettings{}, []RegistryProbeTarget{{Registry: "ghcr", URL: server.URL}})
	if err != nil || len(results) != 1 || !results[0].Available || tokens.Load() != 1 || requests.Load() != 2 || redirected.Load() != 1 {
		t.Fatalf("Bearer/redirect probe=%+v err=%v token=%d manifest=%d redirected=%d", results, err, tokens.Load(), requests.Load(), redirected.Load())
	}
	if strings.Contains(results[0].Detail, token) || strings.Contains(results[0].Detail, "redirect-secret") {
		t.Fatalf("probe detail leaked a token: %+v", results[0])
	}
}

func TestRegistryProbeHTTPFailuresAndRedaction(t *testing.T) {
	for _, tc := range []struct {
		name, challenge, status, detail string
		code                            int
	}{
		{"html401", "", "auth_required", "HTTP 401", http.StatusUnauthorized},
		{"basic401", `Basic realm="private"`, "auth_required", "HTTP 401", http.StatusUnauthorized},
		{"html403", "", "auth_required", "HTTP 403", http.StatusForbidden},
		{"missing_manifest", "", "unavailable", "HTTP 404", http.StatusNotFound},
		{"rate_limited", "", "unknown", "HTTP 429", http.StatusTooManyRequests},
		{"server_error", "", "unavailable", "HTTP 503", http.StatusServiceUnavailable},
		{"unsupported_method", "", "unknown", "HTTP 405", http.StatusMethodNotAllowed},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if tc.challenge != "" {
					w.Header().Set("WWW-Authenticate", tc.challenge)
				}
				w.Header().Set("Content-Type", "text/html")
				w.WriteHeader(tc.code)
				_, _ = w.Write([]byte(`<html>remote-secret https://userinfo:password@host/path?token=secret Bearer leaked-token</html>`))
			}))
			defer server.Close()
			results, err := ProbeRegistries(context.Background(), RegistrySettings{}, []RegistryProbeTarget{{Registry: "docker_hub", URL: server.URL}})
			if err != nil || len(results) != 1 || results[0].Available || results[0].Status != tc.status || !strings.Contains(results[0].Detail, tc.detail) {
				t.Fatalf("got %+v %v; want %s/%s", results, err, tc.status, tc.detail)
			}
			for _, secret := range []string{"<html>", "remote-secret", "userinfo", "password@", "token=secret", "leaked-token", server.URL} {
				if strings.Contains(results[0].Detail, secret) {
					t.Errorf("detail leaked %s: %s", secret, results[0].Detail)
				}
			}
		})
	}
}

func TestRegistryProbeTokenFailures(t *testing.T) {
	for _, tc := range []struct {
		name, reply, status string
		code                int
	}{
		{"denied", `{"message":"remote-secret"}`, "auth_required", http.StatusForbidden},
		{"missing", `{}`, "auth_required", http.StatusOK},
		{"bad_json", `<html>remote-secret</html>`, "unavailable", http.StatusOK},
		{"not_found", `{}`, "unavailable", http.StatusNotFound},
		{"rate_limited", `{}`, "unknown", http.StatusTooManyRequests},
		{"server_error", `{}`, "unavailable", http.StatusServiceUnavailable},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var tokenCalls atomic.Int32
			realm := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				tokenCalls.Add(1)
				assertRegistryProbeHeaders(t, r)
				if r.Header.Get("Authorization") != "" {
					t.Error("anonymous token endpoint inherited auth")
				}
				w.WriteHeader(tc.code)
				_, _ = w.Write([]byte(tc.reply))
			}))
			defer realm.Close()
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				w.Header().Set("WWW-Authenticate", fmt.Sprintf(`Bearer realm="%s"`, realm.URL))
				w.WriteHeader(http.StatusUnauthorized)
			}))
			defer server.Close()
			results, err := ProbeRegistries(context.Background(), RegistrySettings{}, []RegistryProbeTarget{{Registry: "docker_hub", URL: server.URL}})
			if err != nil || len(results) != 1 || results[0].Available || results[0].Status != tc.status || tokenCalls.Load() != 1 {
				t.Fatalf("token result=%+v err=%v calls=%d", results, err, tokenCalls.Load())
			}
			if strings.Contains(results[0].Detail, "remote-secret") || strings.Contains(results[0].Detail, realm.URL) {
				t.Fatal("token response/realm leaked in detail")
			}
		})
	}
}

func TestRegistryProbeInvalidManifest(t *testing.T) {
	for _, tc := range []struct {
		name, status, detail string
	}{
		{"badjson", "unavailable", "invalid registry manifest JSON"},
		{"schema1", "unknown", "schema1/unknown"},
		{"empty_index", "unavailable", "index is empty"},
		{"bad_index_descriptor", "unavailable", "platform descriptor"},
		{"bad_config", "unavailable", "config descriptor"},
		{"missing_layers", "unavailable", "layers are missing"},
		{"bad_layer", "unavailable", "layer descriptor"},
		{"bad_layer_media", "unavailable", "layer descriptor"},
		{"unknown_media", "unknown", "media type is unsupported"},
		{"wrong_content_type", "unavailable", "media type mismatch"},
		{"invalid_content_type", "unavailable", "Content-Type"},
		{"bad_digest", "unavailable", "sha256 response mismatch"},
		{"missing_digest", "unknown", "omitted manifest sha256 digest"},
		{"oversized", "unavailable", "exceeds 4 MiB"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := registryProbeFixture(t, ociManifest)
			var doc map[string]any
			if err := json.Unmarshal(body, &doc); err != nil {
				t.Fatal(err)
			}
			switch tc.name {
			case "schema1":
				doc["schemaVersion"] = 1
			case "empty_index":
				doc["mediaType"], doc["manifests"] = ociIndex, []registryDescriptor{}
			case "bad_index_descriptor":
				doc["mediaType"], doc["manifests"] = ociIndex, []registryDescriptor{{MediaType: ociManifest, Digest: "sha256:bad", Size: 10}}
			case "bad_config":
				doc["config"] = registryDescriptor{}
			case "missing_layers":
				delete(doc, "layers")
			case "bad_layer":
				doc["layers"] = []registryDescriptor{{MediaType: "application/vnd.oci.image.layer.v1.tar", Digest: "sha256:bad", Size: -1}}
			case "bad_layer_media":
				doc["layers"] = []registryDescriptor{{MediaType: "invalid", Digest: registryDigest([]byte("layer")), Size: 5}}
			case "unknown_media":
				doc["mediaType"] = "application/unknown"
			}
			body, _ = json.Marshal(doc)
			if tc.name == "badjson" {
				body = []byte(`<html>remote-secret https://user:secret@host</html>`)
			}
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				contentType, _ := doc["mediaType"].(string)
				if tc.name == "wrong_content_type" {
					contentType = "text/html"
				} else if tc.name == "invalid_content_type" {
					contentType = `invalid;broken="`
				}
				w.Header().Set("Content-Type", contentType)
				if tc.name == "oversized" {
					w.Header().Set("Content-Length", fmt.Sprint(registryBodyLimit+1))
					return
				}
				if tc.name != "missing_digest" {
					digest := registryDigest(body)
					if tc.name == "bad_digest" {
						digest = "sha256:" + strings.Repeat("f", 64)
					}
					w.Header().Set("Docker-Content-Digest", digest)
				}
				_, _ = w.Write(body)
			}))
			defer server.Close()
			results, err := ProbeRegistries(context.Background(), RegistrySettings{}, []RegistryProbeTarget{{Registry: "ghcr", URL: server.URL}})
			if err != nil || len(results) != 1 || results[0].Available || results[0].Status != tc.status || !strings.Contains(results[0].Detail, tc.detail) {
				t.Fatalf("got %+v %v; want %s/%s", results, err, tc.status, tc.detail)
			}
			if strings.Contains(results[0].Detail, "remote-secret") || strings.Contains(results[0].Detail, "user:secret") {
				t.Fatal("remote content leaked in detail")
			}
		})
	}
}

func TestRegistryProbeNoFallbackAndV2IsNotEnough(t *testing.T) {
	var fallbackCalls, manifestCalls atomic.Int32
	body := registryProbeFixture(t, ociIndex)
	fallback := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fallbackCalls.Add(1)
		writeRegistryTestBody(w, ociIndex, body)
	}))
	defer fallback.Close()
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/v2/" {
			w.WriteHeader(http.StatusOK)
			return
		}
		manifestCalls.Add(1)
		w.WriteHeader(http.StatusNotFound)
	}))
	defer bad.Close()
	settings := RegistrySettings{DockerHubMirrors: []string{fallback.URL}, GHCRMirrors: []string{fallback.URL}, UseMirrors: true}
	results, err := ProbeRegistries(context.Background(), settings, []RegistryProbeTarget{{Registry: "docker_hub", URL: bad.URL}, {Registry: "ghcr", URL: bad.URL}})
	if err != nil || len(results) != 2 || results[0].Status != "unavailable" || results[1].Status != "unavailable" || manifestCalls.Load() != 2 || fallbackCalls.Load() != 0 {
		t.Fatalf("fallback/root-endpoint masked failures: %+v %v manifest=%d fallback=%d", results, err, manifestCalls.Load(), fallbackCalls.Load())
	}
}

func TestRegistryProbeOrderNormalizationAndDeduplication(t *testing.T) {
	body := registryProbeFixture(t, ociManifest)
	var goodCalls, badCalls atomic.Int32
	good := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		goodCalls.Add(1)
		if r.URL.Path != "/v2/cache/fjcpc-edu/dockerman/manifests/latest" && r.URL.Path != "/v2/cache/library/alpine/manifests/latest" {
			t.Error("namespace/registry lost in request")
		}
		writeRegistryTestBody(w, ociManifest, body)
	}))
	defer good.Close()
	bad := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		badCalls.Add(1)
		w.WriteHeader(http.StatusNotFound)
	}))
	defer bad.Close()
	targets := []RegistryProbeTarget{{Registry: "ghcr", URL: good.URL + "/cache/"}, {Registry: "docker_hub", URL: bad.URL}, {Registry: "ghcr", URL: good.URL + "/cache"}, {Registry: "docker_hub", URL: good.URL + "/cache"}}
	before := append([]RegistryProbeTarget(nil), targets...)
	results, err := ProbeRegistries(context.Background(), RegistrySettings{}, targets)
	if err != nil || len(results) != len(targets) || goodCalls.Load() != 2 || badCalls.Load() != 1 {
		t.Fatalf("dedup result=%+v err=%v good=%d bad=%d", results, err, goodCalls.Load(), badCalls.Load())
	}
	if !reflect.DeepEqual(results[0], results[2]) || results[0].Status != "available" || results[1].Status != "unavailable" || results[3].Registry != "docker_hub" || !reflect.DeepEqual(targets, before) {
		t.Fatalf("order/duplicate result or caller target changed: %+v", results)
	}
}

func TestRegistryProbeDraftProxyAndNoProxy(t *testing.T) {
	t.Setenv("HTTP_PROXY", "http://environment-proxy.invalid:1234")
	t.Setenv("HTTPS_PROXY", "http://environment-proxy.invalid:1234")
	t.Setenv("NO_PROXY", "*")
	body := registryProbeFixture(t, ociIndex)
	var proxyCalls, directCalls atomic.Int32
	proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		proxyCalls.Add(1)
		assertRegistryProbeHeaders(t, r)
		if r.URL.Host == "registry-fixture.invalid" && r.URL.Path == "/v2/cache/fjcpc-edu/dockerman/manifests/latest" {
			writeRegistryTestBody(w, ociIndex, body)
		} else {
			w.WriteHeader(http.StatusForbidden)
		}
	}))
	defer proxy.Close()
	settings := RegistrySettings{ProxyURL: proxy.URL}
	results, err := ProbeRegistries(context.Background(), settings, []RegistryProbeTarget{{Registry: "ghcr", URL: "http://registry-fixture.invalid/cache"}})
	if err != nil || len(results) != 1 || !results[0].Available || proxyCalls.Load() != 1 {
		t.Fatalf("draft proxy was not used: %+v %v calls=%d", results, err, proxyCalls.Load())
	}
	direct := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		directCalls.Add(1)
		writeRegistryTestBody(w, ociIndex, body)
	}))
	defer direct.Close()
	settings.NoProxy = "127.0.0.1"
	settings.DockerHubMirrors = []string{direct.URL + "/"}
	before := RegistrySettings{ProxyURL: settings.ProxyURL, NoProxy: settings.NoProxy, DockerHubMirrors: append([]string(nil), settings.DockerHubMirrors...)}
	results, err = ProbeRegistries(context.Background(), settings, []RegistryProbeTarget{{Registry: "docker_hub", URL: direct.URL}})
	if err != nil || len(results) != 1 || !results[0].Available || directCalls.Load() != 1 || proxyCalls.Load() != 1 || !reflect.DeepEqual(settings, before) {
		t.Fatalf("draft NO_PROXY failed or settings were mutated: %+v %v proxy=%d direct=%d", results, err, proxyCalls.Load(), directCalls.Load())
	}
	settings.NoProxy = ""
	results, err = ProbeRegistries(context.Background(), settings, []RegistryProbeTarget{{Registry: "docker_hub", URL: direct.URL}})
	if err != nil || len(results) != 1 || results[0].Status != "auth_required" || directCalls.Load() != 1 || proxyCalls.Load() != 2 {
		t.Fatalf("draft NO_PROXY did not control routing independently of environment: %+v %v", results, err)
	}
}

func TestRegistryProbeInvalidInputStartsNoRequests(t *testing.T) {
	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { requests.Add(1) }))
	defer server.Close()
	valid := RegistryProbeTarget{Registry: "docker_hub", URL: server.URL}
	for _, raw := range []string{"", "ftp://host", "https://userinfo:draft-secret@host", "https://host?token=draft-secret", "https://host/#fragment", "https://host:70000", "https://bad_host", "https://host/../cache", "https://host/cache//nested", "https://host/%2e%2e", " https://host"} {
		results, err := ProbeRegistries(context.Background(), RegistrySettings{}, []RegistryProbeTarget{valid, {Registry: "ghcr", URL: raw}})
		if err == nil || results != nil || strings.Contains(err.Error(), "draft-secret") || strings.Contains(err.Error(), "userinfo") {
			t.Errorf("invalid URL accepted or echoed: %q %+v %v", raw, results, err)
		}
	}
	for _, registry := range []string{"", "docker.io", "DockerHub", "other"} {
		if results, err := ProbeRegistries(context.Background(), RegistrySettings{}, []RegistryProbeTarget{valid, {Registry: registry, URL: server.URL}}); err == nil || results != nil {
			t.Errorf("invalid registry accepted: %s %+v %v", registry, results, err)
		}
	}
	for _, settings := range []RegistrySettings{
		{ProxyURL: "http://userinfo:draft-secret@proxy"}, {ProxyURL: "http://proxy/cache"}, {NoProxy: "host:bad"}, {NoProxy: "10.0.0.0/33"}, {NoProxy: "host\nother"},
		{DockerHubMirrors: []string{"https://host?token=draft-secret"}}, {GHCRMirrors: []string{"ftp://host"}}, {DockerHubMirrors: make([]string, 17)},
	} {
		results, err := ProbeRegistries(context.Background(), settings, []RegistryProbeTarget{valid})
		if err == nil || results != nil || strings.Contains(err.Error(), "draft-secret") || strings.Contains(err.Error(), "userinfo") {
			t.Errorf("invalid settings accepted or echoed: %+v %v", results, err)
		}
	}
	tooMany := make([]RegistryProbeTarget, 65)
	for i := range tooMany {
		tooMany[i] = valid
	}
	if results, err := ProbeRegistries(context.Background(), RegistrySettings{}, tooMany); err == nil || results != nil {
		t.Fatalf("65 targets accepted: %+v %v", results, err)
	}
	if results, err := ProbeRegistries(nil, RegistrySettings{}, []RegistryProbeTarget{valid}); err == nil || results != nil {
		t.Fatalf("nil context accepted: %+v %v", results, err)
	}
	if results, err := ProbeRegistries(context.Background(), RegistrySettings{}, nil); err != nil || results == nil || len(results) != 0 {
		t.Fatalf("empty batch contract: %+v %v", results, err)
	}
	if requests.Load() != 0 {
		t.Fatalf("validation started %d requests", requests.Load())
	}
}

func TestRegistryProbeFourConcurrentAnd64Targets(t *testing.T) {
	body := registryProbeFixture(t, ociManifest)
	var active, peak, count atomic.Int32
	entered, release := make(chan struct{}, 64), make(chan struct{})
	var once sync.Once
	releaseAll := func() { once.Do(func() { close(release) }) }
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		count.Add(1)
		current := active.Add(1)
		defer active.Add(-1)
		for old := peak.Load(); current > old && !peak.CompareAndSwap(old, current); old = peak.Load() {
		}
		entered <- struct{}{}
		select {
		case <-release:
			writeRegistryTestBody(w, ociManifest, body)
		case <-r.Context().Done():
		}
	}))
	defer server.Close()
	defer releaseAll()
	targets := make([]RegistryProbeTarget, 64)
	for i := range targets {
		targets[i] = RegistryProbeTarget{Registry: "docker_hub", URL: fmt.Sprintf("%s/cache-%d", server.URL, i)}
	}
	done := make(chan []RegistryProbeResult, 1)
	errorsCh := make(chan error, 1)
	go func() {
		results, err := ProbeRegistries(context.Background(), RegistrySettings{}, targets)
		done <- results
		errorsCh <- err
	}()
	for i := 0; i < 4; i++ {
		select {
		case <-entered:
		case <-time.After(2 * time.Second):
			t.Fatal("did not start four probe workers")
		}
	}
	select {
	case <-entered:
		t.Fatal("started a fifth concurrent probe")
	case <-time.After(30 * time.Millisecond):
	}
	releaseAll()
	select {
	case results := <-done:
		if err := <-errorsCh; err != nil || len(results) != 64 {
			t.Fatalf("64 target batch failed: len=%d err=%v", len(results), err)
		}
		for i, result := range results {
			if !result.Available || result.URL != targets[i].URL {
				t.Errorf("result order/availability %d: %+v", i, result)
			}
		}
	case <-time.After(3 * time.Second):
		t.Fatal("probe workers did not finish")
	}
	if peak.Load() != 4 || count.Load() != 64 {
		t.Fatalf("peak=%d requests=%d; want 4/64", peak.Load(), count.Load())
	}
}

func TestRegistryProbeCancellation(t *testing.T) {
	for _, mode := range []string{"before", "during", "parent_deadline"} {
		t.Run(mode, func(t *testing.T) {
			var calls atomic.Int32
			entered := make(chan struct{}, 8)
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls.Add(1)
				entered <- struct{}{}
				<-r.Context().Done()
			}))
			defer server.Close()
			ctx, cancel := context.WithCancel(context.Background())
			if mode == "parent_deadline" {
				cancel()
				ctx, cancel = context.WithTimeout(context.Background(), 50*time.Millisecond)
			}
			defer cancel()
			if mode == "before" {
				cancel()
			}
			targets := make([]RegistryProbeTarget, 8)
			for i := range targets {
				targets[i] = RegistryProbeTarget{Registry: "ghcr", URL: fmt.Sprintf("%s/cache-%d", server.URL, i)}
			}
			done := make(chan []RegistryProbeResult, 1)
			errorsCh := make(chan error, 1)
			go func() {
				results, err := ProbeRegistries(ctx, RegistrySettings{}, targets)
				done <- results
				errorsCh <- err
			}()
			if mode == "during" {
				for i := 0; i < 4; i++ {
					select {
					case <-entered:
					case <-time.After(time.Second):
						t.Fatal("probe requests did not start")
					}
				}
				cancel()
			}
			select {
			case results := <-done:
				if err := <-errorsCh; !errors.Is(err, ctx.Err()) || len(results) != len(targets) {
					t.Fatalf("canceled batch lost results/context error: %+v %v", results, err)
				}
				for i, result := range results {
					if result.Status != "unknown" || result.Available || result.URL != targets[i].URL {
						t.Errorf("cancellation became a source result: %+v", result)
					}
				}
			case <-time.After(time.Second):
				t.Fatal("probe ignored cancellation")
			}
			if calls.Load() > 4 || mode == "before" && calls.Load() != 0 {
				t.Fatalf("queued targets continued after cancellation: %d", calls.Load())
			}
		})
	}
}

func TestRegistryProbeTenSecondTimeout(t *testing.T) {
	if testing.Short() {
		t.Skip("10-second request budget check")
	}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { <-r.Context().Done() }))
	defer server.Close()
	start := time.Now()
	results, err := ProbeRegistries(context.Background(), RegistrySettings{}, []RegistryProbeTarget{{Registry: "docker_hub", URL: server.URL}})
	elapsed := time.Since(start)
	if err != nil || len(results) != 1 || results[0].Status != "unavailable" || results[0].Available || !strings.Contains(results[0].Detail, "timed out") || elapsed < 9*time.Second || elapsed > 13*time.Second || results[0].DurationMS < 9000 || results[0].DurationMS > 13000 {
		t.Fatalf("per-target deadline result=%+v err=%v elapsed=%s", results, err, elapsed)
	}
}

func TestRegistryProbeTLSAndTransportClassification(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { t.Error("untrusted TLS certificate was accepted") }))
	defer server.Close()
	results, err := ProbeRegistries(context.Background(), RegistrySettings{}, []RegistryProbeTarget{{Registry: "docker_hub", URL: server.URL}})
	if err != nil || len(results) != 1 || results[0].Status != "unavailable" || !strings.Contains(results[0].Detail, "TLS") {
		t.Fatalf("TLS failure=%+v %v", results, err)
	}
	for _, tc := range []struct {
		err    error
		detail string
	}{
		{&net.DNSError{Err: "remote-secret", Name: "private-host"}, "DNS lookup failed"},
		{tls.RecordHeaderError{Msg: "remote-secret"}, "TLS"},
		{context.DeadlineExceeded, "timed out"},
		{errors.New("connection remote-secret"), "connection/TLS error"},
	} {
		status, detail := registryProbeFailure(context.Background(), context.Background(), &registryProbeTransport{err: tc.err}, errors.New("registry connection/TLS/timeout error"))
		if status != "unavailable" || !strings.Contains(detail, tc.detail) || strings.Contains(detail, "remote-secret") || strings.Contains(detail, "private-host") {
			t.Errorf("transport classification=%s/%s", status, detail)
		}
	}
}

// Public requests are explicit opt-in so the ordinary suite remains offline.
func TestRegistryProbePublicSources(t *testing.T) {
	if os.Getenv("DOCKERMAN_TEST_PUBLIC_REGISTRIES") != "1" {
		t.Skip("set DOCKERMAN_TEST_PUBLIC_REGISTRIES=1 to check the public manifests")
	}
	results, err := ProbeRegistries(context.Background(), RegistrySettings{}, []RegistryProbeTarget{
		{Registry: "docker_hub", URL: "https://registry-1.docker.io"},
		{Registry: "ghcr", URL: "https://ghcr.io"},
	})
	if err != nil || len(results) != 2 {
		t.Fatalf("public probe failed: %+v %v", results, err)
	}
	for _, result := range results {
		t.Logf("registry=%s status=%s available=%v duration_ms=%d detail=%s", result.Registry, result.Status, result.Available, result.DurationMS, result.Detail)
		if result.Status != "available" || !result.Available {
			t.Errorf("public manifest not verified for %s", result.Registry)
		}
	}
}
