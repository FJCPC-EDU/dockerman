package docker

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
)

func registryScriptClient(t *testing.T, serve http.HandlerFunc) *registryClient {
	t.Helper()
	c := registryTestClient(t)
	c.http.Transport = selfUpdateRoundTripper(func(r *http.Request) (*http.Response, error) {
		w := httptest.NewRecorder()
		serve(w, r)
		resp := w.Result()
		resp.Request = r
		return resp, nil
	})
	return c
}

func TestRegistryPrivateSessionAuthentication(t *testing.T) {
	platform := registryPlatform{OS: "linux", Architecture: "amd64"}
	img := makeRegistryTestImage(t, platform, "private")
	for _, mode := range []string{"basic", "bearer"} {
		t.Run(mode, func(t *testing.T) {
			const username, password, token = "fixture-user", "fixture-private-password", "fixture-private-token"
			tokenRequests := 0
			c := registryScriptClient(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodGet || r.URL.Host != "private.example" || strings.Contains(r.URL.String(), password) || r.Header.Get("Proxy-Authorization") != "" {
					t.Error("private check used an unsafe request")
				}
				if r.URL.Path == "/token" {
					tokenRequests++
					user, pass, ok := r.BasicAuth()
					if !ok || user != username || pass != password || r.URL.Query().Get("scope") != "repository:team/dockerman:pull" || r.URL.Query().Get("service") != "fixture" {
						t.Error("token request lost credentials or pull scope")
					}
					_ = json.NewEncoder(w).Encode(map[string]string{"access_token": token})
					return
				}
				if mode == "bearer" && r.Header.Get("Authorization") != "Bearer "+token {
					user, pass, ok := r.BasicAuth()
					if !ok || user != username || pass != password {
						t.Error("first source request did not use its session credentials")
					}
					w.Header().Set("WWW-Authenticate", `Bearer realm="https://private.example/token",service="fixture",scope="repository:team/dockerman:pull"`)
					w.WriteHeader(http.StatusUnauthorized)
					return
				}
				if mode == "basic" {
					user, pass, ok := r.BasicAuth()
					if !ok || user != username || pass != password {
						t.Error("Basic registry request lost credentials")
					}
				}
				if strings.Contains(r.URL.Path, "/blobs/") {
					writeRegistryTestBody(w, ociConfig, img.config)
				} else {
					writeRegistryTestBody(w, ociManifest, img.manifest)
				}
			})
			base, _ := url.Parse("https://private.example")
			s := registrySession{client: c, route: registryRoute{base: base, repository: "team/dockerman", selector: "latest", original: true}, username: username, password: password}
			got, err := s.resolve(context.Background(), platform)
			if err != nil || got.imageID != img.configID || got.manifestDigest != img.digest || tokenRequests != map[string]int{"basic": 0, "bearer": 1}[mode] {
				t.Fatalf("private %s failed: %+v %v, tokens=%d", mode, got, err, tokenRequests)
			}
		})
	}
}

func TestRegistryPrivateRealmCredentialBoundary(t *testing.T) {
	for _, tc := range []struct {
		source, realm     string
		original, allowed bool
	}{
		{"https://private.example", "https://private.example/token", true, true},
		{"https://registry-1.docker.io", "https://auth.docker.io/token", true, true},
		{"https://ghcr.io", "https://ghcr.io/token", true, true},
		{"https://private.example", "https://other.example/token", true, false},
		{"https://ghcr.io", "https://auth.docker.io/token", true, false},
		{"https://registry-1.docker.io", "https://auth.docker.io.evil.example/token", true, false},
		{"https://registry-1.docker.io", "https://auth.docker.io:444/token", true, false},
		{"https://private.example", "http://private.example/token", true, false},
		{"http://private.example", "https://private.example/token", true, false},
		{"https://private.example", "https://private.example/token", false, false},
	} {
		t.Run(tc.source+"_"+tc.realm+fmt.Sprint(tc.original), func(t *testing.T) {
			requests := 0
			c := registryScriptClient(t, func(w http.ResponseWriter, r *http.Request) {
				requests++
				user, pass, ok := r.BasicAuth()
				if !ok || user != "fixture-user" || pass != "fixture-password" {
					t.Error("trusted realm did not receive only its explicit Basic credentials")
				}
				_, _ = w.Write([]byte(`{"token":"fixture-token"}`))
			})
			base, _ := url.Parse(tc.source)
			s := registrySession{client: c, route: registryRoute{base: base, repository: "team/dockerman", original: tc.original}, username: "fixture-user", password: "fixture-password"}
			_, err := s.bearerToken(context.Background(), []string{fmt.Sprintf(`Bearer realm="%s"`, tc.realm)})
			if (err == nil) != tc.allowed || (!tc.allowed && requests != 0) {
				t.Fatalf("realm boundary: allowed=%v requests=%d err=%v", tc.allowed, requests, err)
			}
			if err != nil && (strings.Contains(err.Error(), "fixture-") || strings.Contains(err.Error(), tc.realm)) {
				t.Fatal("realm rejection disclosed credentials or remote URL")
			}
		})
	}
}

func TestRegistryPrivateRedirectAndSessionIsolation(t *testing.T) {
	platform := registryPlatform{OS: "linux", Architecture: "amd64"}
	img := makeRegistryTestImage(t, platform, "redirect")
	private := true
	redirects := 0
	c := registryScriptClient(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Host == "redirect.example" {
			redirects++
			if r.Header.Get("Authorization") != "" || r.Header.Get("Proxy-Authorization") != "" {
				t.Error("credentials leaked across a redirect")
			}
		} else if private {
			user, pass, ok := r.BasicAuth()
			if !ok || user != "fixture-user" || pass != "fixture-password" {
				t.Error("private source lost its session credentials")
			}
			http.Redirect(w, r, "https://redirect.example"+r.URL.Path, http.StatusTemporaryRedirect)
			return
		} else if r.Header.Get("Authorization") != "" {
			t.Error("later public scan inherited private session credentials")
		}
		if strings.Contains(r.URL.Path, "/blobs/") {
			writeRegistryTestBody(w, ociConfig, img.config)
		} else {
			writeRegistryTestBody(w, ociManifest, img.manifest)
		}
	})
	base, _ := url.Parse("https://private.example")
	route := registryRoute{base: base, repository: "team/dockerman", selector: "latest", original: true}
	s := registrySession{client: c, route: route, username: "fixture-user", password: "fixture-password"}
	if got, err := s.resolve(context.Background(), platform); err != nil || got.imageID != img.configID || redirects != 2 {
		t.Fatalf("private redirect failed: %+v %v redirects=%d", got, err, redirects)
	}
	private = false
	if _, err := c.resolveRoute(context.Background(), route, platform); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		scheme   string
		original bool
	}{{"http", true}, {"https", false}} {
		base, _ := url.Parse(tc.scheme + "://private.example")
		s := registrySession{client: c, route: registryRoute{base: base, original: tc.original}, username: "fixture-user", password: "fixture-password"}
		if _, _, err := s.get(context.Background(), "manifests", "latest"); err == nil {
			t.Fatal("sent private credentials to an HTTP source or mirror")
		}
	}
}

func TestRegistrySelfUpdateRoutesUseOriginIdentityAndPins(t *testing.T) {
	platform := registryPlatform{OS: "linux", Architecture: "amd64"}
	origin := makeRegistryTestImage(t, platform, "origin")
	stale := makeRegistryTestImage(t, platform, "stale")
	for _, mode := range []string{"matching_mirror", "stale_mirror", "origin_unavailable", "pinned", "private", "private_denied"} {
		t.Run(mode, func(t *testing.T) {
			mirrorCalls := 0
			c := registryScriptClient(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodGet {
					t.Error("registry update check made a write request")
				}
				img := origin
				if r.URL.Host == "mirror.example" {
					mirrorCalls++
					if r.Header.Get("Authorization") != "" || !strings.HasPrefix(r.URL.Path, "/v2/cache/team/dockerman/") {
						t.Error("mirror received credentials or lost its repository namespace")
					}
					if mode == "stale_mirror" {
						img = stale
					}
				} else if mode == "origin_unavailable" {
					w.WriteHeader(http.StatusServiceUnavailable)
					return
				} else if mode == "private_denied" {
					w.WriteHeader(http.StatusUnauthorized)
					_, _ = w.Write([]byte("fixture-user fixture-password fixture-token"))
					return
				}
				if mode == "private" {
					user, pass, ok := r.BasicAuth()
					if !ok || user != "fixture-user" || pass != "fixture-password" {
						t.Error("private origin lost its credentials")
					}
				}
				if strings.Contains(r.URL.Path, "/blobs/") {
					writeRegistryTestBody(w, ociConfig, img.config)
				} else {
					writeRegistryTestBody(w, ociManifest, img.manifest)
				}
			})
			raw := "ghcr.io/team/dockerman:latest"
			if mode == "pinned" {
				raw = "ghcr.io/team/dockerman@" + origin.digest
			}
			ref, err := normalizeImageReference(raw)
			if err != nil {
				t.Fatal(err)
			}
			username, password := "", ""
			if mode == "private" || mode == "private_denied" {
				username, password = "fixture-user", "fixture-password"
			}
			got, route, err := c.resolveSelfUpdate(context.Background(), ref, RegistrySettings{UseMirrors: true, GHCRMirrors: []string{"https://mirror.example/cache"}}, platform, username, password)
			if mode == "private_denied" {
				if err == nil || mirrorCalls != 0 || got != (registryIdentity{}) || strings.Contains(err.Error(), "fixture-") {
					t.Fatalf("private failure leaked credentials or silently fell back to a mirror: %+v %v calls=%d", got, err, mirrorCalls)
				}
				return
			}
			wantOrigin := mode == "stale_mirror" || mode == "pinned" || mode == "private"
			if err != nil || got.imageID != origin.configID || got.manifestDigest != origin.digest || route.original != wantOrigin || ((mode == "pinned" || mode == "private") && mirrorCalls != 0) {
				t.Fatalf("wrong route/identity: %+v %+v %v calls=%d", got, route, err, mirrorCalls)
			}
			route.selector = got.manifestDigest
			want := "mirror.example/cache/team/dockerman@" + origin.digest
			if wantOrigin {
				want = "ghcr.io/team/dockerman@" + origin.digest
			}
			if route.pullRef() != want {
				t.Fatalf("digest was bound to a different source: %s", route.pullRef())
			}
		})
	}
}
