package docker

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"dockerman/internal/store"

	"github.com/docker/docker/api/types"
	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/image"
)

type scannerDockerFixture struct {
	mu              sync.Mutex
	images          []image.Summary
	containers      []types.Container
	inspects        map[string]types.ImageInspect
	containerJSON   map[string]types.ContainerJSON
	pullIDs         map[string]string
	pullRepoDigests []string
	pullErrors      map[string]string
	pullBody        string
	daemonMirrors   []string
	pulls           []string
	tags            []string
	imageListError  bool
	containerError  bool
	architecture    string
}

func newScannerDocker(t *testing.T) (*scannerDockerFixture, *Manager) {
	t.Helper()
	f := &scannerDockerFixture{
		images: []image.Summary{}, containers: []types.Container{},
		inspects: map[string]types.ImageInspect{}, containerJSON: map[string]types.ContainerJSON{},
		pullIDs: map[string]string{}, pullErrors: map[string]string{}, architecture: "x86_64",
	}
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		defer f.mu.Unlock()
		w.Header().Set("Content-Type", "application/json")
		path := strings.TrimPrefix(r.URL.Path, "/v1.47")
		switch {
		case path == "/info":
			json.NewEncoder(w).Encode(map[string]any{
				"OSType":         "linux",
				"Architecture":   f.architecture,
				"RegistryConfig": map[string]any{"Mirrors": f.daemonMirrors},
			})
		case path == "/images/json":
			if f.imageListError {
				w.WriteHeader(http.StatusInternalServerError)
				json.NewEncoder(w).Encode(map[string]string{"message": "images unavailable token=fixture-secret"})
				return
			}
			json.NewEncoder(w).Encode(f.images)
		case path == "/containers/json":
			if r.URL.Query().Get("all") != "1" {
				t.Error("scanner missed stopped containers")
			}
			if f.containerError {
				w.WriteHeader(http.StatusInternalServerError)
				json.NewEncoder(w).Encode(map[string]string{"message": "containers unavailable"})
				return
			}
			json.NewEncoder(w).Encode(f.containers)
		case strings.HasPrefix(path, "/containers/") && strings.HasSuffix(path, "/json"):
			id := strings.TrimSuffix(strings.TrimPrefix(path, "/containers/"), "/json")
			if value, ok := f.containerJSON[id]; ok {
				json.NewEncoder(w).Encode(value)
			} else {
				w.WriteHeader(http.StatusNotFound)
				json.NewEncoder(w).Encode(map[string]string{"message": "no container config"})
			}
		case path == "/images/create":
			name := r.URL.Query().Get("fromImage")
			separator := ":"
			if strings.HasPrefix(r.URL.Query().Get("tag"), "sha256:") {
				separator = "@"
			}
			ref, err := normalizeImageReference(name + separator + r.URL.Query().Get("tag"))
			if err != nil {
				t.Error("bad daemon pull ref", name, r.URL.RawQuery)
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			f.pulls = append(f.pulls, ref.ref)
			if message := f.pullErrors[ref.domain]; message != "" {
				json.NewEncoder(w).Encode(map[string]string{"error": message})
				return
			}
			id := f.pullIDs[ref.domain]
			if !validSHA256(id) {
				json.NewEncoder(w).Encode(map[string]string{"error": "fixture source missing"})
				return
			}
			f.inspects[ref.ref] = types.ImageInspect{ID: id, RepoDigests: append([]string{}, f.pullRepoDigests...), Os: "linux", Architecture: "amd64"}
			if f.pullBody != "" {
				_, _ = w.Write([]byte(f.pullBody))
			} else {
				json.NewEncoder(w).Encode(map[string]string{"status": "download complete"})
			}
		case strings.HasPrefix(path, "/images/") && strings.HasSuffix(path, "/tag"):
			id := strings.TrimSuffix(strings.TrimPrefix(path, "/images/"), "/tag")
			ref, err := normalizeImageReference(r.URL.Query().Get("repo") + ":" + r.URL.Query().Get("tag"))
			if err != nil || !validSHA256(id) {
				t.Error("bad tag mutation", id, r.URL.RawQuery)
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			f.tags = append(f.tags, ref.ref+"="+id)
			f.inspects[ref.ref] = types.ImageInspect{ID: id, RepoDigests: append([]string{}, f.pullRepoDigests...), Os: "linux", Architecture: "amd64"}
			w.WriteHeader(http.StatusCreated)
		case r.Method == http.MethodDelete && strings.HasPrefix(path, "/images/"):
			json.NewEncoder(w).Encode([]map[string]string{{"Deleted": strings.TrimPrefix(path, "/images/")}})
		case strings.HasPrefix(path, "/images/") && strings.HasSuffix(path, "/json"):
			key := strings.TrimSuffix(strings.TrimPrefix(path, "/images/"), "/json")
			if value, ok := f.inspects[key]; ok {
				json.NewEncoder(w).Encode(value)
			} else {
				w.WriteHeader(http.StatusNotFound)
				json.NewEncoder(w).Encode(map[string]string{"message": "no local image"})
			}
		default:
			t.Error("unexpected Docker request " + r.Method + " " + path)
			w.WriteHeader(http.StatusNotFound)
		}
	})
	return f, m
}

func newScannerDB(t *testing.T) *store.DB {
	t.Helper()
	db, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Close() })
	return db
}

func scannerResult(t *testing.T, state UpdateScanState, ref string) ImageUpdateResult {
	t.Helper()
	for _, result := range state.Results {
		if result.Ref == ref {
			return result
		}
	}
	t.Fatalf("missing result %s: %+v", ref, state.Results)
	return ImageUpdateResult{}
}

func waitScannerCondition(t *testing.T, condition func() bool) {
	t.Helper()
	deadline := time.After(3 * time.Second)
	ticker := time.NewTicker(5 * time.Millisecond)
	defer ticker.Stop()
	for !condition() {
		select {
		case <-ticker.C:
		case <-deadline:
			t.Fatal("scanner condition timed out")
		}
	}
}

// The proxy rejects origin CONNECT so every test remains local, including pull fallback.
func scannerOfflineProxy(t *testing.T) string {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	}))
	t.Cleanup(server.Close)
	return server.URL
}

func setScannerMirrors(t *testing.T, scanner *UpdateScanner, mirrors ...string) {
	t.Helper()
	if err := scanner.SaveRegistrySettings(context.Background(), RegistrySettings{UseMirrors: true, DockerHubMirrors: mirrors, ProxyURL: scannerOfflineProxy(t), NoProxy: "127.0.0.0/8,::1"}); err != nil {
		t.Fatal(err)
	}
}

func TestScannerSettingsPersistenceCopiesAndSaveFailure(t *testing.T) {
	db := newScannerDB(t)
	s := NewUpdateScanner(nil, db)
	state := s.State()
	if !state.Settings.Enabled || state.Settings.IntervalMinutes != 60 || state.Scanning || state.NextScanAt != nil || state.Results == nil {
		t.Fatalf("bad defaults %+v", state)
	}
	settings := RegistrySettings{UseMirrors: true, DockerHubMirrors: []string{"https://mirror.example/"}, ProxyURL: "http://proxy.example:3128", NoProxy: "localhost,10.0.0.0/8"}
	if err := s.SaveRegistrySettings(context.Background(), settings); err != nil {
		t.Fatal(err)
	}
	settings.DockerHubMirrors[0] = "https://mutated.example"
	copy := s.RegistrySettings()
	copy.DockerHubMirrors[0] = "https://changed.example"
	if s.RegistrySettings().DockerHubMirrors[0] != "https://mirror.example" {
		t.Fatal("caller changed live registry settings")
	}
	if err := s.SaveScanSettings(context.Background(), ScanSettings{Enabled: false, IntervalMinutes: 1}); err != nil {
		t.Fatal(err)
	}
	restarted := NewUpdateScanner(nil, db)
	if restarted.State().Settings != s.State().Settings || restarted.RegistrySettings().ProxyURL != "http://proxy.example:3128" || restarted.RegistrySettings().DockerHubMirrors[0] != "https://mirror.example" {
		t.Fatal("settings were not persisted")
	}
	for _, bad := range []int{0, -1, 10081} {
		if err := s.SaveScanSettings(context.Background(), ScanSettings{Enabled: true, IntervalMinutes: bad}); err == nil {
			t.Fatal("accepted bad interval", bad)
		}
	}
	if err := s.SaveRegistrySettings(context.Background(), RegistrySettings{ProxyURL: "http://user:password@proxy.example"}); err == nil {
		t.Fatal("persisted proxy credentials")
	}
	old := s.State().Settings
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	if err := s.SaveScanSettings(context.Background(), ScanSettings{Enabled: true, IntervalMinutes: 5}); err == nil || s.State().Settings != old {
		t.Fatal("failed database save changed scan settings", err)
	}
	if err := s.SaveRegistrySettings(context.Background(), RegistrySettings{}); err == nil || s.RegistrySettings().ProxyURL != "http://proxy.example:3128" {
		t.Fatal("failed database save changed registry settings", err)
	}
}

func TestScannerActualContainerImageIDAndMissingComposeTags(t *testing.T) {
	platform, _ := engineRegistryPlatform("linux", "amd64")
	remote := makeRegistryTestImage(t, platform, "new")
	oldID := "sha256:" + strings.Repeat("a", 64)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "/blobs/") {
			writeRegistryTestBody(w, ociConfig, remote.config)
		} else {
			writeRegistryTestBody(w, ociManifest, remote.manifest)
		}
	}))
	defer server.Close()
	for _, source := range []string{"tag-new-container-old", "tag-new-container-summary-id", "local-tag-new-container-summary-id", "summary-id-inspect-failed", "deleted-tag-summary-ref", "deleted-tag-container-config", "ambiguous-containers", "ambiguous-container-summary-ids", "running-container-beats-stopped-helper", "local-inspect-digest", "invalid-container-id"} {
		t.Run(source, func(t *testing.T) {
			f, m := newScannerDocker(t)
			extra := []string{"alpine"}
			f.mu.Lock()
			switch source {
			case "tag-new-container-old":
				f.images = []image.Summary{{ID: remote.configID, RepoTags: []string{"alpine:latest"}}}
				f.containers = []types.Container{{ID: "app", Image: "alpine:latest", ImageID: oldID, State: "running"}}
			case "tag-new-container-summary-id", "local-tag-new-container-summary-id", "summary-id-inspect-failed", "ambiguous-container-summary-ids":
				// Docker substitutes the old config ID in summary.Image after the configured tag moves.
				f.images = []image.Summary{{ID: remote.configID, RepoTags: []string{"alpine:latest"}}, {ID: oldID}}
				f.containers = []types.Container{{ID: "app", Image: oldID, ImageID: oldID, State: "exited"}}
				if source != "summary-id-inspect-failed" {
					f.containerJSON["app"] = types.ContainerJSON{ContainerJSONBase: &types.ContainerJSONBase{ID: "app", Image: oldID}, Config: &container.Config{Image: "alpine:latest"}}
				}
				if source == "local-tag-new-container-summary-id" || source == "summary-id-inspect-failed" {
					extra = nil
				}
				if source == "ambiguous-container-summary-ids" {
					f.containers = append(f.containers, types.Container{ID: "app2", Image: "alpine:latest", ImageID: remote.configID})
				}
			case "deleted-tag-summary-ref":
				f.images = []image.Summary{{ID: oldID, RepoTags: []string{"<none>:<none>"}}}
				f.containers = []types.Container{{ID: "app", Image: "docker.io/library/alpine:latest", ImageID: oldID, State: "exited"}}
			case "deleted-tag-container-config":
				f.images = []image.Summary{{ID: oldID}}
				f.containers = []types.Container{{ID: "app", Image: oldID, ImageID: oldID, State: "exited"}}
				f.containerJSON["app"] = types.ContainerJSON{ContainerJSONBase: &types.ContainerJSONBase{ID: "app", Image: oldID}, Config: &container.Config{Image: "alpine"}}
			case "ambiguous-containers":
				f.images = []image.Summary{{ID: remote.configID, RepoTags: []string{"alpine:latest"}}}
				f.containers = []types.Container{{ID: "app", Image: "alpine", ImageID: oldID}, {ID: "app2", Image: "alpine:latest", ImageID: remote.configID}}
			case "running-container-beats-stopped-helper":
				// The self-update helper stays behind as an exited container on the previous image.
				f.images = []image.Summary{{ID: remote.configID, RepoTags: []string{"alpine:latest"}}, {ID: oldID}}
				f.containers = []types.Container{{ID: "helper", Image: "alpine:latest", ImageID: oldID, State: "exited"}, {ID: "app", Image: "alpine:latest", ImageID: remote.configID, State: "running"}}
			case "invalid-container-id":
				f.images = []image.Summary{{ID: remote.configID, RepoTags: []string{"alpine:latest"}}}
				f.containers = []types.Container{{ID: "app", Image: "alpine:latest", ImageID: "broken-id"}}
			case "local-inspect-digest":
				f.images = []image.Summary{{ID: oldID}}
				extra = []string{"alpine@" + remote.digest}
				f.inspects["docker.io/library/alpine@"+remote.digest] = types.ImageInspect{ID: oldID, RepoDigests: []string{"alpine@" + remote.digest}}
			}
			f.mu.Unlock()
			db := newScannerDB(t)
			s := NewUpdateScanner(m, db)
			setScannerMirrors(t, s, server.URL)
			if err := s.Scan(context.Background(), extra, nil); source == "summary-id-inspect-failed" {
				if err == nil {
					t.Fatal("unresolved current container identity did not fail the scan")
				}
			} else if err != nil {
				t.Fatal(err)
			}
			key := "docker.io/library/alpine:latest"
			if source == "local-inspect-digest" {
				key = "docker.io/library/alpine@" + remote.digest
			}
			got := scannerResult(t, s.State(), key)
			switch source {
			case "ambiguous-containers", "ambiguous-container-summary-ids", "invalid-container-id", "summary-id-inspect-failed":
				if got.Status != "unknown" || got.ImageID != "" || got.UpdateAvailable != nil {
					t.Fatalf("ambiguous current identity became boolean %+v", got)
				}
			case "local-inspect-digest":
				if got.Status != "pinned" || got.UpdateAvailable != nil || got.ImageID != oldID {
					t.Fatalf("digest pin was compared/identity lost %+v", got)
				}
			case "running-container-beats-stopped-helper":
				if got.Status != "current" || got.ImageID != remote.configID || got.UpdateAvailable == nil || *got.UpdateAvailable {
					t.Fatalf("stopped helper container shadowed the running image %+v", got)
				}
			default:
				if got.Status != "update" || got.ImageID != oldID || got.RemoteImageID != remote.configID || got.UpdateAvailable == nil || !*got.UpdateAvailable {
					t.Fatalf("current container identity was replaced with newer local tag %+v", got)
				}
			}
			restored := scannerResult(t, NewUpdateScanner(m, db).State(), key)
			if restored.Status != got.Status || restored.ImageID != got.ImageID || restored.CheckedAt != got.CheckedAt {
				t.Fatal("scan result was not persisted")
			}
		})
	}
}

func TestScannerDedupeConcurrencyAndIncrementalResults(t *testing.T) {
	platform, _ := engineRegistryPlatform("linux", "amd64")
	img := makeRegistryTestImage(t, platform, "concurrency")
	var active, peak, requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		count := active.Add(1)
		defer active.Add(-1)
		for old := peak.Load(); count > old && !peak.CompareAndSwap(old, count); old = peak.Load() {
		}
		requests.Add(1)
		time.Sleep(5 * time.Millisecond)
		if strings.Contains(r.URL.Path, "/blobs/") {
			writeRegistryTestBody(w, ociConfig, img.config)
		} else {
			writeRegistryTestBody(w, ociManifest, img.manifest)
		}
	}))
	defer server.Close()
	f, m := newScannerDocker(t)
	f.mu.Lock()
	tags := []string{}
	for i := 0; i < 12; i++ {
		tags = append(tags, fmt.Sprintf("fixture/app%d:latest", i))
	}
	f.images = []image.Summary{{ID: img.configID, RepoTags: tags}}
	f.mu.Unlock()
	s := NewUpdateScanner(m, newScannerDB(t))
	setScannerMirrors(t, s, server.URL)
	oldRef := "ghcr.io/org/old:latest"
	oldBool := true
	s.mu.Lock()
	s.state.Results = []ImageUpdateResult{{Ref: oldRef, ImageID: "sha256:" + strings.Repeat("a", 64), RemoteImageID: "sha256:" + strings.Repeat("b", 64), Status: "update", UpdateAvailable: &oldBool, CheckedAt: 1}}
	s.mu.Unlock()
	var logs []string
	if err := s.Scan(context.Background(), []string{tags[0], "docker.io/" + tags[0], tags[1], tags[1]}, func(line string) { logs = append(logs, line) }); err != nil {
		t.Fatal(err)
	}
	if peak.Load() > scanWorkers || peak.Load() < 2 || requests.Load() != 24 || len(logs) != 12 {
		t.Fatalf("workers/dedupe: peak=%d requests=%d logs=%d", peak.Load(), requests.Load(), len(logs))
	}
	if got := scannerResult(t, s.State(), oldRef); got.Status != "update" || got.CheckedAt != 1 || got.UpdateAvailable == nil || !*got.UpdateAvailable {
		t.Fatal("unseen old result was discarded or set current", got)
	}
	state := s.State()
	got := scannerResult(t, state, "docker.io/"+tags[0])
	if got.Status != "current" || got.CheckedAt < time.Now().Unix()-5 || got.UpdateAvailable == nil || *got.UpdateAvailable {
		t.Fatal("fresh check missing real timestamp/identity", got)
	}
	*state.Results[0].UpdateAvailable = false
	if s.State().Results[0].UpdateAvailable != nil && *s.State().Results[0].UpdateAvailable == false && s.State().Results[0].Status == "update" {
		t.Fatal("State returned a writable boolean pointer")
	}
	f.mu.Lock()
	f.imageListError = true
	f.mu.Unlock()
	if err := s.Scan(context.Background(), nil, nil); err == nil || strings.Contains(s.State().Error, "fixture-secret") {
		t.Fatal("inventory error was hidden/leaked", err)
	}
	if scannerResult(t, s.State(), oldRef).Status != "update" {
		t.Fatal("failed inventory scan dropped old result")
	}
}

func TestScannerMarksUntrackedReferences(t *testing.T) {
	s := NewUpdateScanner(nil, newScannerDB(t))
	live, err := normalizeImageReference("ghcr.io/new/app:latest")
	if err != nil {
		t.Fatal(err)
	}
	stale, err := normalizeImageReference("docker.io/old/app:latest")
	if err != nil {
		t.Fatal(err)
	}
	value := true
	s.mu.Lock()
	s.state.Results = []ImageUpdateResult{
		{Ref: stale.ref, Status: "update", UpdateAvailable: &value, CheckedAt: 1},
		{Ref: live.ref, Status: "current", UpdateAvailable: &value, CheckedAt: 1},
	}
	s.mu.Unlock()
	s.markUntracked([]imageScanTarget{{key: live.ref, ref: live}})
	state := s.State()
	if got := scannerResult(t, state, stale.ref); got.Tracked == nil || *got.Tracked || got.Status != "update" || got.UpdateAvailable == nil || !*got.UpdateAvailable {
		t.Fatalf("stale reference must be untracked but keep its history: %+v", got)
	}
	if got := scannerResult(t, state, live.ref); got.Tracked == nil || !*got.Tracked {
		t.Fatalf("scanned reference must stay tracked: %+v", got)
	}
}

func TestScannerMissingComposeReferenceSkipsRegistryAndRetiresHistory(t *testing.T) {
	var requests atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requests.Add(1)
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer server.Close()
	_, m := newScannerDocker(t)
	s := NewUpdateScanner(m, newScannerDB(t))
	setScannerMirrors(t, s, server.URL)
	ref := "docker.io/library/removed:latest"
	tracked, changed := true, true
	s.state.Results = []ImageUpdateResult{{Ref: ref, ImageID: "sha256:" + strings.Repeat("a", 64), Status: "update", Tracked: &tracked, UpdateAvailable: &changed}}
	if err := s.Scan(context.Background(), []string{ref}, nil); err != nil {
		t.Fatal(err)
	}
	got := scannerResult(t, s.State(), ref)
	if got.Status != "missing" || got.Tracked == nil || *got.Tracked || got.UpdateAvailable != nil || got.ImageID != "" || got.Error == "" {
		t.Fatalf("missing Compose ref remained actionable: %+v", got)
	}
	if requests.Load() != 0 {
		t.Fatalf("missing local ref queried registry %d times", requests.Load())
	}
}

func TestScannerUnknownComposeIdentitySkipsRegistryAndTracking(t *testing.T) {
	for _, id := range []string{"", "invalid-image-id"} {
		t.Run("inspect="+id, func(t *testing.T) {
			var requests atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				requests.Add(1)
				w.WriteHeader(http.StatusInternalServerError)
			}))
			defer server.Close()
			f, m := newScannerDocker(t)
			ref := "docker.io/library/unknown:latest"
			f.inspects[ref] = types.ImageInspect{ID: id}
			s := NewUpdateScanner(m, newScannerDB(t))
			setScannerMirrors(t, s, server.URL)
			if err := s.Scan(context.Background(), []string{ref}, nil); err != nil {
				t.Fatal(err)
			}
			got := scannerResult(t, s.State(), ref)
			if got.Status != "unknown" || got.Tracked == nil || *got.Tracked || got.ImageID != "" || got.RemoteImageID != "" || got.UpdateAvailable != nil || got.Error == "" {
				t.Fatalf("unknown local identity remained actionable: %+v", got)
			}
			if requests.Load() != 0 {
				t.Fatalf("unknown local ref queried registry %d times", requests.Load())
			}
		})
	}
}

func TestScannerPrivateFailureDoesNotBecomeCurrent(t *testing.T) {
	var private atomic.Bool
	platform, _ := engineRegistryPlatform("linux", "amd64")
	img := makeRegistryTestImage(t, platform, "private")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if private.Load() {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte("token=private-secret"))
			return
		}
		if strings.Contains(r.URL.Path, "/blobs/") {
			writeRegistryTestBody(w, ociConfig, img.config)
		} else {
			writeRegistryTestBody(w, ociManifest, img.manifest)
		}
	}))
	defer server.Close()
	f, m := newScannerDocker(t)
	f.mu.Lock()
	f.images = []image.Summary{{ID: img.configID, RepoTags: []string{"alpine:latest"}}}
	f.mu.Unlock()
	s := NewUpdateScanner(m, newScannerDB(t))
	setScannerMirrors(t, s, server.URL)
	if err := s.Scan(context.Background(), nil, nil); err != nil {
		t.Fatal(err)
	}
	private.Store(true)
	if err := s.Scan(context.Background(), nil, nil); err != nil {
		t.Fatal("per-ref private unknown should be a completed scan", err)
	}
	got := scannerResult(t, s.State(), "docker.io/library/alpine:latest")
	if got.Status != "unknown" || got.UpdateAvailable != nil || got.Error == "" || got.CheckedAt < time.Now().Unix()-5 || strings.Contains(got.Error, "private-secret") {
		t.Fatalf("private failure became current/leaked %+v", got)
	}
}

func TestScannerStartScheduleSettingsAndStop(t *testing.T) {
	db := newScannerDB(t)
	old := time.Now().Add(-24 * time.Hour).Unix()
	if err := db.SetJSON(context.Background(), updateScanStateKey, UpdateScanState{Settings: ScanSettings{Enabled: true, IntervalMinutes: 1}, Scanning: true, LastScanAt: &old, NextScanAt: &old, Results: []ImageUpdateResult{}}); err != nil {
		t.Fatal(err)
	}
	_, m := newScannerDocker(t)
	s := NewUpdateScanner(m, db)
	if s.State().Scanning || s.State().StartedAt != nil || s.State().NextScanAt != nil {
		t.Fatal("persisted in-flight timer was replayed")
	}
	var calls atomic.Int32
	refs := func(ctx context.Context) ([]string, error) {
		calls.Add(1)
		return nil, nil
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	defer s.Stop()
	s.Start(ctx, refs)
	s.Start(ctx, refs)
	waitScannerCondition(t, func() bool {
		state := s.State()
		return calls.Load() == 1 && !state.Scanning && state.LastScanAt != nil && *state.LastScanAt > old
	})
	state := s.State()
	if state.NextScanAt == nil || *state.NextScanAt < *state.LastScanAt+59 || *state.NextScanAt > *state.LastScanAt+61 {
		t.Fatalf("next timer is not completion + interval %+v", state)
	}
	before := time.Now().Unix()
	if err := s.SaveScanSettings(ctx, ScanSettings{Enabled: true, IntervalMinutes: 2}); err != nil {
		t.Fatal(err)
	}
	if next := s.State().NextScanAt; next == nil || *next < before+119 || *next > time.Now().Unix()+121 {
		t.Fatalf("interval change did not replace timer: %v", next)
	}
	// Advance only the internal deadline; no minute-long test sleep or alternate scheduler exists.
	s.mu.Lock()
	s.next = time.Now().Add(10 * time.Millisecond)
	s.state.NextScanAt = unixTimePointer(s.next)
	s.mu.Unlock()
	s.notify()
	waitScannerCondition(t, func() bool { return calls.Load() == 2 && !s.State().Scanning })
	if err := s.SaveScanSettings(ctx, ScanSettings{Enabled: false, IntervalMinutes: 2}); err != nil || s.State().NextScanAt != nil {
		t.Fatal("disabled scan has a scheduled timer", err)
	}
	s.Stop()
	if s.State().NextScanAt != nil || s.State().Scanning {
		t.Fatal("stopped scanner still scheduled/scanning")
	}
	if err := s.Scan(ctx, nil, nil); err == nil {
		t.Fatal("scan started after Stop")
	}
	s.Start(ctx, refs)
	if err := s.Scan(ctx, nil, nil); err != nil {
		t.Fatal("Start did not resume scanner", err)
	}
	if calls.Load() != 2 {
		t.Fatal("disabled scanner ran an extra startup/catch-up check")
	}
}

func TestScannerDueLookupClearsNextAndHonorsDisable(t *testing.T) {
	_, m := newScannerDocker(t)
	s := NewUpdateScanner(m, newScannerDB(t))
	entered, resume := make(chan struct{}), make(chan struct{})
	s.Start(context.Background(), func(ctx context.Context) ([]string, error) {
		close(entered)
		select {
		case <-resume:
			return nil, nil
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	})
	defer s.Stop()
	select {
	case <-entered:
	case <-time.After(time.Second):
		t.Fatal("scheduled lookup did not start")
	}
	if s.State().NextScanAt != nil {
		t.Fatal("already-fired timer was still exposed as a future scan")
	}
	if err := s.SaveScanSettings(context.Background(), ScanSettings{Enabled: false, IntervalMinutes: 60}); err != nil {
		t.Fatal(err)
	}
	close(resume)
	<-time.After(20 * time.Millisecond)
	s.Stop()
	if s.State().StartedAt != nil || s.State().LastScanAt != nil {
		t.Fatal("disabled scheduled lookup started a new image scan")
	}
}

func TestScannerStopCancelsAndWaitsWithoutReentry(t *testing.T) {
	entered := make(chan struct{}, scanWorkers)
	var active atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		active.Add(1)
		defer active.Add(-1)
		entered <- struct{}{}
		<-r.Context().Done()
	}))
	defer server.Close()
	f, m := newScannerDocker(t)
	f.mu.Lock()
	f.images = []image.Summary{{ID: "sha256:" + strings.Repeat("a", 64), RepoTags: []string{"alpine:latest", "busybox:latest", "nginx:latest", "redis:latest", "postgres:latest"}}}
	f.mu.Unlock()
	s := NewUpdateScanner(m, newScannerDB(t))
	setScannerMirrors(t, s, server.URL)
	s.Start(context.Background(), nil)
	select {
	case <-entered:
	case <-time.After(2 * time.Second):
		t.Fatal("startup scan did not start asynchronously")
	}
	if err := s.Scan(context.Background(), nil, nil); err == nil {
		t.Fatal("duplicate scan was accepted")
	}
	done := make(chan struct{})
	go func() { s.Stop(); close(done) }()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("Stop did not cancel/wait for active requests")
	}
	waitScannerCondition(t, func() bool { return active.Load() == 0 })
	if s.State().Scanning || s.State().NextScanAt != nil {
		t.Fatal("stop completed before scan workers/timer ended")
	}
	for _, result := range s.State().Results {
		if result.UpdateAvailable != nil || result.Status != "unknown" {
			t.Fatal("canceled check was marked current", result)
		}
	}
}

func TestScannerBoundedSavedResultsAndSnapshots(t *testing.T) {
	results := make([]ImageUpdateResult, 0, 2501)
	id := "sha256:" + strings.Repeat("a", 64)
	for i := 0; i < 2500; i++ {
		results = append(results, ImageUpdateResult{Ref: fmt.Sprintf("alpine:v%d", i), ImageID: id, Status: "current", CheckedAt: int64(i), Error: "token=saved-secret"})
	}
	results = append(results, ImageUpdateResult{Ref: "https://user:secret@example.com/image"})
	out := validatedStoredResults(results)
	if len(out) != maxScanRefs || out[0].CheckedAt != 2499 || out[len(out)-1].CheckedAt != 500 {
		t.Fatal("cache cap/dedup order is wrong", len(out))
	}
	for _, result := range out {
		if result.Status != "unknown" || result.UpdateAvailable != nil || strings.Contains(result.Error, "saved-secret") {
			t.Fatal("unverified cache fabricated current or leaked", result)
		}
	}
	value := true
	at := int64(1)
	s := NewUpdateScanner(nil, newScannerDB(t))
	s.mu.Lock()
	s.state.Results = []ImageUpdateResult{{Ref: "docker.io/library/alpine:latest", UpdateAvailable: &value}}
	s.state.StartedAt, s.state.LastScanAt, s.state.NextScanAt = &at, &at, &at
	s.mu.Unlock()
	copy := s.State()
	*copy.Results[0].UpdateAvailable, *copy.StartedAt, *copy.LastScanAt, *copy.NextScanAt = false, 8, 9, 10
	live := s.State()
	if !*live.Results[0].UpdateAvailable || *live.StartedAt != 1 || *live.LastScanAt != 1 || *live.NextScanAt != 1 {
		t.Fatal("State exposes mutable pointers")
	}
}

func TestScannerMirrorPullOrderConfigVerificationAndRetag(t *testing.T) {
	platform, _ := engineRegistryPlatform("linux", "amd64")
	img := makeRegistryTestImage(t, platform, "pull")
	mirror := func() *httptest.Server {
		server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.Contains(r.URL.Path, "/blobs/") {
				writeRegistryTestBody(w, ociConfig, img.config)
			} else {
				writeRegistryTestBody(w, ociManifest, img.manifest)
			}
		}))
		t.Cleanup(server.Close)
		return server
	}
	first, second := mirror(), mirror()
	firstRoute, secondRoute := registryTestRoute(t, first), registryTestRoute(t, second)
	for _, mode := range []string{"success-after-first-failure", "config-mismatch", "repo-digest-mismatch", "unknown-daemon-result", "unknown-daemon-result-repo-digest", "pinned-no-retag", "bounded-progress", "progress-too-large", "old-configured-container", "old-container-summary-id", "ambiguous-container-summary-ids", "summary-id-inspect-failed"} {
		t.Run(mode, func(t *testing.T) {
			f, m := newScannerDocker(t)
			f.mu.Lock()
			f.pullErrors[firstRoute.base.Host] = "password=fixture-password token=fixture-token"
			f.pullIDs[secondRoute.base.Host] = img.configID
			f.pullErrors["docker.io"] = "origin pull unavailable"
			oldID := "sha256:" + strings.Repeat("a", 64)
			f.inspects["docker.io/library/alpine:latest"] = types.ImageInspect{ID: oldID}
			raw := "alpine"
			switch mode {
			case "config-mismatch":
				f.pullIDs[secondRoute.base.Host] = "sha256:" + strings.Repeat("b", 64)
			case "repo-digest-mismatch":
				f.pullRepoDigests = []string{"docker.io/library/alpine@sha256:" + strings.Repeat("c", 64)}
			case "unknown-daemon-result":
				f.pullIDs["docker.io"], f.pullErrors["docker.io"] = img.configID, ""
			case "unknown-daemon-result-repo-digest":
				f.pullIDs["docker.io"], f.pullErrors["docker.io"] = img.configID, ""
				f.pullRepoDigests = []string{"docker.io/library/alpine@sha256:" + strings.Repeat("d", 64)}
			case "pinned-no-retag":
				raw = "alpine@" + img.digest
				f.pullIDs["docker.io"], f.pullErrors["docker.io"] = img.configID, ""
			case "bounded-progress":
				var stream strings.Builder
				for i := 0; i < 300; i++ {
					fmt.Fprintf(&stream, "{\"status\":\"layer %d\"}\n", i)
				}
				f.pullBody = stream.String()
			case "progress-too-large":
				f.pullBody = `{"status":"` + strings.Repeat("x", 8<<20) + `"}`
			case "old-configured-container":
				f.images = []image.Summary{{ID: oldID}}
				f.containers = []types.Container{{ID: "app", Image: "alpine:latest", ImageID: oldID, State: "running"}}
			case "old-container-summary-id", "ambiguous-container-summary-ids", "summary-id-inspect-failed":
				f.images = []image.Summary{{ID: img.configID, RepoTags: []string{"alpine:latest"}}, {ID: oldID}}
				f.inspects["docker.io/library/alpine:latest"] = types.ImageInspect{ID: img.configID}
				f.containers = []types.Container{{ID: "app", Image: oldID, ImageID: oldID, State: "running"}}
				if mode != "summary-id-inspect-failed" {
					f.containerJSON["app"] = types.ContainerJSON{ContainerJSONBase: &types.ContainerJSONBase{ID: "app", Image: oldID}, Config: &container.Config{Image: "alpine:latest"}}
				}
				if mode == "ambiguous-container-summary-ids" {
					f.containers = append(f.containers, types.Container{ID: "app2", Image: "alpine:latest", ImageID: img.configID, State: "running"})
				}
			}
			f.mu.Unlock()
			db := newScannerDB(t)
			s := NewUpdateScanner(m, db)
			setScannerMirrors(t, s, first.URL, second.URL)
			if mode == "unknown-daemon-result" || mode == "unknown-daemon-result-repo-digest" || mode == "pinned-no-retag" {
				if err := s.SaveRegistrySettings(context.Background(), RegistrySettings{ProxyURL: scannerOfflineProxy(t)}); err != nil {
					t.Fatal(err)
				}
			}
			var logs []string
			err := s.PullImage(context.Background(), raw, func(line string) { logs = append(logs, line) })
			f.mu.Lock()
			pulls, tags := append([]string{}, f.pulls...), append([]string{}, f.tags...)
			originalID := f.inspects["docker.io/library/alpine:latest"].ID
			f.mu.Unlock()
			if mode == "config-mismatch" || mode == "repo-digest-mismatch" || mode == "progress-too-large" || mode == "unknown-daemon-result" {
				if err == nil || originalID != oldID {
					t.Fatalf("failed verification changed original tag: err=%v original=%s", err, originalID)
				}
				for _, tag := range tags {
					if !strings.HasSuffix(tag, "="+oldID) {
						t.Fatalf("failed verification wrote a new image to the original repo: tags=%v", tags)
					}
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			key := "docker.io/library/alpine:latest"
			if mode == "pinned-no-retag" {
				key = "docker.io/library/alpine@" + img.digest
				if len(tags) != 0 || len(pulls) != 1 || !strings.HasPrefix(pulls[0], "docker.io/") {
					t.Fatalf("digest pin was routed/retagged pulls=%v tags=%v", pulls, tags)
				}
			} else if mode != "unknown-daemon-result" && mode != "unknown-daemon-result-repo-digest" {
				if len(pulls) != 2 || !strings.HasPrefix(pulls[0], firstRoute.base.Host+"/") || !strings.HasPrefix(pulls[1], secondRoute.base.Host+"/") || len(tags) != 1 || tags[0] != key+"="+img.configID {
					t.Fatalf("wrong route order/original tag pulls=%v tags=%v", pulls, tags)
				}
				if strings.Contains(pulls[0], ":tmp-") || strings.Contains(pulls[1], ":tmp-") || !strings.HasSuffix(pulls[1], ":latest") {
					t.Fatalf("daemon pull must request the published tag: %v", pulls)
				}
			}
			got := scannerResult(t, s.State(), key)
			if mode == "unknown-daemon-result" || mode == "unknown-daemon-result-repo-digest" {
				if got.Status != "unknown" || got.UpdateAvailable != nil || got.ImageID != img.configID || got.RemoteImageID != "" {
					t.Fatal("unknown metadata fabricated current", got)
				}
			} else if mode == "old-configured-container" || mode == "old-container-summary-id" {
				if got.Status != "update" || got.ImageID != oldID || got.RemoteImageID != img.configID || got.UpdateAvailable == nil || !*got.UpdateAvailable {
					t.Fatal("pull fabricated current while container still uses old config ID", got)
				}
			} else if mode == "ambiguous-container-summary-ids" || mode == "summary-id-inspect-failed" {
				if got.Status != "unknown" || got.ImageID != "" || got.RemoteImageID != img.configID || got.UpdateAvailable != nil {
					t.Fatal("pull fabricated a boolean for unresolved actual container identities", got)
				}
			} else if mode != "pinned-no-retag" && (got.Status != "current" || got.RemoteImageID != img.configID || got.UpdateAvailable == nil || *got.UpdateAvailable) {
				t.Fatal("verified pull did not record config identity", got)
			}
			joined := strings.Join(logs, " ")
			if strings.Contains(joined, "fixture-password") || strings.Contains(joined, "fixture-token") {
				t.Fatal("pull error/progress leaked credentials", joined)
			}
			if mode == "bounded-progress" && len(logs) > 262 {
				t.Fatal("unbounded pull progress", len(logs))
			}
			persisted, err := db.Setting(context.Background(), updateScanStateKey)
			if err != nil || strings.Contains(persisted, "fixture-token") || strings.Contains(persisted, "fixture-password") {
				t.Fatal("pull result leaked credentials", err)
			}
		})
	}
}

func TestScannerUsesDaemonDockerHubMirrorForPull(t *testing.T) {
	platform, _ := engineRegistryPlatform("linux", "amd64")
	img := makeRegistryTestImage(t, platform, "daemon-mirror")
	metadata := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "/blobs/") {
			writeRegistryTestBody(w, ociConfig, img.config)
			return
		}
		writeRegistryTestBody(w, ociManifest, img.manifest)
	}))
	defer metadata.Close()
	f, manager := newScannerDocker(t)
	f.daemonMirrors = []string{"https://fnos-mirror.example"}
	f.pullIDs["docker.io"] = img.configID
	s := NewUpdateScanner(manager, newScannerDB(t))
	setScannerMirrors(t, s, metadata.URL)
	if err := s.PullImageSingle(context.Background(), "docker.io/linzixuanzz/daidai-panel:latest", nil); err != nil {
		t.Fatal(err)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.pulls) != 1 || f.pulls[0] != "docker.io/linzixuanzz/daidai-panel:latest" {
		t.Fatalf("daemon pull did not request the published Docker Hub tag: got %v", f.pulls)
	}
}

// When the registry manifest is readable but its config blob is not, the verified
// manifest digest is still usable evidence: the daemon pull is accepted as long as
// its repository digest matches that manifest, instead of rejecting the tag outright.
func TestScannerVerifiesPullByManifestDigestWhenConfigUnavailable(t *testing.T) {
	platform, _ := engineRegistryPlatform("linux", "amd64")
	img := makeRegistryTestImage(t, platform, "manifest-only")
	metadata := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "/blobs/") {
			http.Error(w, "config blob unavailable", http.StatusBadGateway)
			return
		}
		writeRegistryTestBody(w, ociManifest, img.manifest)
	}))
	defer metadata.Close()
	f, manager := newScannerDocker(t)
	f.daemonMirrors = []string{"https://fnos-mirror.example"}
	f.pullIDs["docker.io"] = img.configID
	f.pullRepoDigests = []string{"docker.io/library/manifest-only@" + img.digest}
	s := NewUpdateScanner(manager, newScannerDB(t))
	setScannerMirrors(t, s, metadata.URL)
	var logs []string
	if err := s.PullImageSingle(context.Background(), "docker.io/library/manifest-only:latest", func(line string) { logs = append(logs, line) }); err != nil {
		t.Fatalf("manifest-digest verification should accept the pull: %v logs=%v", err, logs)
	}
	f.mu.Lock()
	pulls := append([]string{}, f.pulls...)
	f.mu.Unlock()
	if len(pulls) != 1 || pulls[0] != "docker.io/library/manifest-only:latest" {
		t.Fatalf("manifest-only pull did not reach the daemon for the published tag: %v", pulls)
	}
}

func TestDaemonPullRouteUsesConfiguredDockerHubMirrorBoundary(t *testing.T) {
	ref, err := normalizeImageReference("docker.io/linzixuanzz/daidai-panel:latest")
	if err != nil {
		t.Fatal(err)
	}
	configured := registryRoutes(ref, RegistrySettings{UseMirrors: true, DockerHubMirrors: []string{"https://app-mirror.example"}})[0]
	configured.selector = "sha256:" + strings.Repeat("a", 64)
	if got := daemonPullRoute(ref, configured, nil).pullRef(); !strings.HasPrefix(got, "app-mirror.example/") {
		t.Fatalf("without daemon mirrors, explicit app route changed: %s", got)
	}
	if got := daemonPullRoute(ref, configured, []string{"https://fnos-mirror.example"}).pullRef(); got != "docker.io/linzixuanzz/daidai-panel@sha256:"+strings.Repeat("a", 64) {
		t.Fatalf("configured daemon mirror did not keep original Docker Hub reference: %s", got)
	}
	ghcr, err := normalizeImageReference("ghcr.io/wjma-git/dockerman:latest")
	if err != nil {
		t.Fatal(err)
	}
	ghcrRoute := registryRoutes(ghcr, RegistrySettings{UseMirrors: true, GHCRMirrors: []string{"https://app-mirror.example"}})[0]
	if got := daemonPullRoute(ghcr, ghcrRoute, []string{"https://fnos-mirror.example"}).pullRef(); !strings.HasPrefix(got, "app-mirror.example/") {
		t.Fatalf("Docker Hub daemon mirror incorrectly rewrote GHCR route: %s", got)
	}
}

func TestScannerReportsExactDaemonPullError(t *testing.T) {
	platform, _ := engineRegistryPlatform("linux", "amd64")
	img := makeRegistryTestImage(t, platform, "daemon-error")
	metadata := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "/blobs/") {
			writeRegistryTestBody(w, ociConfig, img.config)
			return
		}
		writeRegistryTestBody(w, ociManifest, img.manifest)
	}))
	defer metadata.Close()
	f, manager := newScannerDocker(t)
	f.daemonMirrors = []string{"https://fnos-mirror.example"}
	f.pullErrors["docker.io"] = "manifest unknown: requested tag does not exist"
	s := NewUpdateScanner(manager, newScannerDB(t))
	setScannerMirrors(t, s, metadata.URL)
	var logs []string
	err := s.PullImageSingle(context.Background(), "docker.io/linzixuanzz/daidai-panel:latest", func(line string) { logs = append(logs, line) })
	if err == nil || !strings.Contains(err.Error(), "manifest unknown") || strings.Contains(err.Error(), "连接镜像注册表超时") {
		t.Fatalf("daemon cause was hidden: %v", err)
	}
	joined := strings.Join(logs, " ")
	for _, expected := range []string{`ref="docker.io/linzixuanzz/daidai-panel:latest"`, `platform="linux/amd64"`, "context-cap=20m", "manifest unknown"} {
		if !strings.Contains(joined, expected) {
			t.Fatalf("pull receipt lacks %q: %s", expected, joined)
		}
	}
}
