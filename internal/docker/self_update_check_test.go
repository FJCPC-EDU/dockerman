package docker

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestSelfUpdateCheckIsReadOnlyAndUsesRunningImage(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	platform := registryPlatform{OS: "linux", Architecture: "amd64"}
	img := makeRegistryTestImage(t, platform, "new")
	arm := makeRegistryTestImage(t, registryPlatform{OS: "linux", Architecture: "arm64", Variant: "v8"}, "other-platform-new")
	index, _ := json.Marshal(registryManifestDocument{SchemaVersion: 2, MediaType: ociIndex, Manifests: []registryDescriptor{
		{MediaType: ociManifest, Digest: img.digest, Size: int64(len(img.manifest)), Platform: platform},
		{MediaType: ociManifest, Digest: arm.digest, Size: int64(len(arm.manifest)), Platform: registryPlatform{OS: "linux", Architecture: "arm64", Variant: "v8"}},
	}})
	for _, mode := range []string{"same_image", "local_tag_already_new", "index_other_platform_changed"} {
		t.Run(mode, func(t *testing.T) {
			registryRequests := 0
			mirror := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				registryRequests++
				if r.Method != http.MethodGet || r.Header.Get("Authorization") != "" {
					t.Error("update check wrote to the registry or sent credentials")
				}
				switch r.URL.Path {
				case "/v2/cache/team/dockerman/manifests/latest":
					if mode == "index_other_platform_changed" {
						writeRegistryTestBody(w, ociIndex, index)
					} else {
						writeRegistryTestBody(w, ociManifest, img.manifest)
					}
				case "/v2/cache/team/dockerman/manifests/" + img.digest:
					writeRegistryTestBody(w, ociManifest, img.manifest)
				case "/v2/cache/team/dockerman/blobs/" + img.configID:
					writeRegistryTestBody(w, ociConfig, img.config)
				default:
					t.Error("checked an unselected platform or unknown path: " + r.URL.Path)
					w.WriteHeader(http.StatusNotFound)
				}
			}))
			defer mirror.Close()
			proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodConnect || r.Host != "ghcr.io:443" {
					t.Error("unexpected origin request escaped the local test proxy")
				}
				w.WriteHeader(http.StatusBadGateway)
			}))
			defer proxy.Close()
			f, cli := newSelfUpdateDocker(t)
			f.image.ID = img.configID // A tag already pulled locally must not hide the running old image.
			if mode != "local_tag_already_new" {
				f.containers[selfUpdateOldID].Image = img.configID
			}
			f.addHelper()
			f.containers[selfUpdateHelperID].State.Running = false
			f.containers[selfUpdateHelperID].State.Status = "exited"
			m := &Manager{cli: cli, selfID: selfUpdateOldID[:12]}
			before := time.Now().Unix()
			got, err := m.CheckSelfUpdate(context.Background(), "ghcr.io/team/dockerman:latest", "", "", RegistrySettings{UseMirrors: true, GHCRMirrors: []string{mirror.URL + "/cache"}, ProxyURL: proxy.URL, NoProxy: "127.0.0.1"})
			if err != nil || got.Image != "ghcr.io/team/dockerman:latest" || got.ContainerID != selfUpdateOldID || got.CurrentImageID != f.containers[selfUpdateOldID].Image || got.RemoteImageID != img.configID || got.UpdateAvailable != (mode == "local_tag_already_new") || got.CheckedAt < before {
				t.Fatalf("wrong update check: %+v %v", got, err)
			}
			manifestDigest := img.digest
			if mode == "index_other_platform_changed" {
				manifestDigest = registryDigest(index)
			}
			wantPull := strings.TrimPrefix(mirror.URL, "http://") + "/cache/team/dockerman@" + manifestDigest
			if got.PullRef != wantPull || registryRequests != map[string]int{"same_image": 2, "local_tag_already_new": 2, "index_other_platform_changed": 3}[mode] {
				t.Fatalf("wrong immutable pull or unnecessary platform requests: %s requests=%d", got.PullRef, registryRequests)
			}
			encoded, _ := json.Marshal(got)
			var object map[string]json.RawMessage
			_ = json.Unmarshal(encoded, &object)
			if len(object) != 6 || object["pull_ref"] != nil || strings.Contains(string(encoded), got.PullRef) {
				t.Fatalf("private execution metadata leaked into public check JSON: %s", encoded)
			}
			for _, action := range f.actions {
				if !strings.HasPrefix(action, "GET ") || strings.Contains(action, "/images/") {
					t.Fatal("check pulled, retagged or modified Docker: " + action)
				}
			}
			if f.containers[selfUpdateHelperID] == nil || len(f.deleted) != 0 || f.volumeDrop || !f.containers[selfUpdateOldID].State.Running {
				t.Fatal("read-only check removed a finished helper or changed the running service")
			}
		})
	}
}

func TestSelfUpdateCheckUnknownFailsWithoutWrites(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	for _, mode := range []string{"private", "rate_limit", "bad_manifest", "platform_unavailable", "canceled"} {
		t.Run(mode, func(t *testing.T) {
			mirror := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch mode {
				case "private":
					w.WriteHeader(http.StatusUnauthorized)
				case "rate_limit":
					w.WriteHeader(http.StatusTooManyRequests)
				default:
					w.Header().Set("Docker-Content-Digest", "sha256:"+strings.Repeat("f", 64))
				}
				_, _ = w.Write([]byte("private-env-token private-env-value fixture-password https://private.example/?token=secret"))
			}))
			defer mirror.Close()
			proxy := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusBadGateway) }))
			defer proxy.Close()
			f, cli := newSelfUpdateDocker(t)
			if mode == "platform_unavailable" {
				f.fail = "info"
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()
			if mode == "canceled" {
				cancel()
			}
			got, err := (&Manager{cli: cli, selfID: selfUpdateOldID[:12]}).CheckSelfUpdate(ctx, "ghcr.io/team/dockerman:latest", "", "", RegistrySettings{UseMirrors: true, GHCRMirrors: []string{mirror.URL}, ProxyURL: proxy.URL, NoProxy: "127.0.0.1"})
			if err == nil || got != (SelfUpdateCheck{}) {
				t.Fatalf("unknown registry state became a successful no-update result: %+v %v", got, err)
			}
			for _, secret := range []string{"private-env-token", "private-env-value", "fixture-password", "https://private.example"} {
				if strings.Contains(err.Error(), secret) {
					t.Fatalf("check error leaked a secret: %v", err)
				}
			}
			for _, action := range f.actions {
				if !strings.HasPrefix(action, "GET ") {
					t.Fatal("failed check modified Docker: " + action)
				}
			}
		})
	}
}

func TestSelfUpdateCheckedStartRejectsStaleOrSameBeforeCleanup(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	for _, mode := range []string{"same_image", "no_update", "stale_container", "stale_image", "invalid_remote", "wrong_pull_ref", "mutable_pull_ref"} {
		t.Run(mode, func(t *testing.T) {
			f, cli := newSelfUpdateDocker(t)
			f.addHelper()
			f.containers[selfUpdateHelperID].State.Running = false
			f.containers[selfUpdateHelperID].State.Status = "exited"
			ref := "ghcr.io/team/dockerman@sha256:" + strings.Repeat("f", 64)
			checked := SelfUpdateCheck{ContainerID: selfUpdateOldID, CurrentImageID: f.containers[selfUpdateOldID].Image, RemoteImageID: f.image.ID, UpdateAvailable: true, PullRef: ref}
			switch mode {
			case "same_image":
				checked.RemoteImageID = checked.CurrentImageID
			case "no_update":
				checked.UpdateAvailable = false
			case "stale_container":
				checked.ContainerID = selfUpdateNewID
			case "stale_image":
				checked.CurrentImageID = "sha256:" + strings.Repeat("f", 64)
			case "invalid_remote":
				checked.RemoteImageID = "unknown"
			case "wrong_pull_ref":
				checked.PullRef = selfUpdateTestRef
			case "mutable_pull_ref":
				ref, checked.PullRef = selfUpdateTestRef, selfUpdateTestRef
			}
			err := (&Manager{cli: cli, selfID: selfUpdateOldID[:12]}).StartSelfUpdate(context.Background(), ref, "", "", &checked, nil)
			if err == nil || len(f.deleted) != 0 || f.containers[selfUpdateHelperID] == nil || !f.containers[selfUpdateOldID].State.Running {
				t.Fatalf("stale/same check passed or cleanup ran first: %v", err)
			}
			for _, action := range f.actions {
				if !strings.HasPrefix(action, "GET ") {
					t.Fatal("rejected checked update modified Docker: " + action)
				}
			}
		})
	}
}

func TestSelfUpdateCheckedPullBindsVerifiedConfigID(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	for _, mode := range []string{"matching", "different_config", "old_config"} {
		t.Run(mode, func(t *testing.T) {
			f, cli := newSelfUpdateDocker(t)
			ref := "ghcr.io/team/dockerman@sha256:" + strings.Repeat("f", 64)
			checked := SelfUpdateCheck{ContainerID: selfUpdateOldID, CurrentImageID: f.containers[selfUpdateOldID].Image, RemoteImageID: f.image.ID, UpdateAvailable: true, PullRef: ref}
			if mode == "different_config" {
				f.image.ID = "sha256:" + strings.Repeat("f", 64)
			} else if mode == "old_config" {
				f.image.ID = checked.CurrentImageID
			}
			err := (&Manager{cli: cli, selfID: selfUpdateOldID[:12]}).StartSelfUpdate(context.Background(), ref, "", "", &checked, nil)
			if (err == nil) != (mode == "matching") || !f.containers[selfUpdateOldID].State.Running || f.volumeDrop {
				t.Fatalf("wrong checked pull outcome: %v", err)
			}
			helper := f.containers[selfUpdateHelperID]
			if mode == "matching" {
				if helper == nil || helper.Config.Image != checked.RemoteImageID || len(helper.Config.Cmd) != 4 || helper.Config.Cmd[3] != ref {
					t.Fatal("helper did not bind the verified immutable image")
				}
			} else if helper != nil || strings.Contains(strings.Join(f.actions, "\n"), "POST /containers/create") {
				t.Fatal("mismatched pulled image still launched an updater")
			}
		})
	}
}

func TestSelfUpdateLegacyHelperStillAllowsSameImage(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	f, cli := newSelfUpdateDocker(t)
	f.image.ID = f.containers[selfUpdateOldID].Image
	m := &Manager{cli: cli, selfID: selfUpdateOldID[:12]}
	if err := m.StartSelfUpdate(context.Background(), selfUpdateTestRef, "", "", nil, nil); err != nil {
		t.Fatal(err)
	}
	if err := runSelfUpdate(context.Background(), cli, selfUpdateOldID, selfUpdateTestRef, "", selfUpdateHelperID[:12], nil); err != nil {
		t.Fatal(err)
	}
	if f.containers[selfUpdateNewID] == nil || f.containers[selfUpdateNewID].Image != f.image.ID || !f.healthSeen || f.volumeDrop {
		t.Fatal("legacy authorized same-image helper behavior was broken")
	}
}
func TestSelfUpdateHandsConfiguredTagToHelper(t *testing.T) {
	t.Setenv("DOCKERMAN_SELF_ID", "")
	for _, mode := range []string{"tag", "pinned_tag_target", "no_check"} {
		t.Run(mode, func(t *testing.T) {
			f, cli := newSelfUpdateDocker(t)
			ref := "ghcr.io/team/dockerman@sha256:" + strings.Repeat("f", 64)
			checked := &SelfUpdateCheck{
				Image: "ghcr.io/team/dockerman:latest", ContainerID: selfUpdateOldID,
				CurrentImageID: f.containers[selfUpdateOldID].Image, RemoteImageID: f.image.ID,
				UpdateAvailable: true, PullRef: ref,
			}
			want := []string{"--self-update", "apply", selfUpdateOldID, ref, "ghcr.io/team/dockerman:latest"}
			if mode == "pinned_tag_target" {
				checked.Image = "ghcr.io/team/dockerman@sha256:" + strings.Repeat("a", 64)
				want = want[:4]
			}
			pass := checked
			if mode == "no_check" {
				pass, want = nil, want[:4]
			}
			if err := (&Manager{cli: cli, selfID: selfUpdateOldID[:12]}).StartSelfUpdate(context.Background(), ref, "", "", pass, nil); err != nil {
				t.Fatal(err)
			}
			helper := f.containers[selfUpdateHelperID]
			if helper == nil || !reflect.DeepEqual([]string(helper.Config.Cmd), want) {
				t.Fatalf("helper did not receive the reusable tag: %+v", helper)
			}
		})
	}
}

func TestSelfUpdateCheckKeepsDockerHubReferenceForDaemonMirror(t *testing.T) {
	platform := registryPlatform{OS: "linux", Architecture: "amd64"}
	img := makeRegistryTestImage(t, platform, "dockerhub-daemon-mirror")
	mirror := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v2/cache/linzixuanzz/dockerman/manifests/latest":
			writeRegistryTestBody(w, ociManifest, img.manifest)
		case "/v2/cache/linzixuanzz/dockerman/manifests/" + img.digest:
			writeRegistryTestBody(w, ociManifest, img.manifest)
		case "/v2/cache/linzixuanzz/dockerman/blobs/" + img.configID:
			writeRegistryTestBody(w, ociConfig, img.config)
		default:
			t.Errorf("unexpected registry path: %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer mirror.Close()
	f, cli := newSelfUpdateDocker(t)
	f.daemonMirrors = []string{"https://fnos-mirror.example"}
	f.image.ID = img.configID
	m := &Manager{cli: cli, selfID: selfUpdateOldID[:12]}

	got, err := m.CheckSelfUpdate(context.Background(), "docker.io/linzixuanzz/dockerman:latest", "", "", RegistrySettings{
		UseMirrors:       true,
		DockerHubMirrors: []string{mirror.URL + "/cache"},
	})
	if err != nil {
		t.Fatal(err)
	}
	want := "docker.io/linzixuanzz/dockerman@" + img.digest
	if got.PullRef != want || !got.UpdateAvailable {
		t.Fatalf("daemon mirror did not preserve Docker Hub pull reference: got %+v want %s", got, want)
	}
}
