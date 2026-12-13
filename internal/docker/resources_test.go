package docker

import (
	"context"
	"encoding/json"
	"github.com/docker/docker/api/types"
	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/image"
	"github.com/docker/docker/client"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func dockerHTTPFixture(t *testing.T, handler http.HandlerFunc) *Manager {
	t.Helper()
	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	c, err := client.NewClientWithOpts(client.WithHost(server.URL), client.WithVersion("1.47"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = c.Close() })
	return &Manager{cli: c}
}
func TestVolumesFailClosedOnAssociationError(t *testing.T) {
	removed := false
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == "DELETE":
			removed = true
			w.WriteHeader(204)
		case strings.HasSuffix(r.URL.Path, "/volumes"):
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"Volumes":[{"Name":"data","Driver":"local"}]}`))
		case strings.Contains(r.URL.Path, "/volumes/data"):
			_, _ = w.Write([]byte(`{"Name":"data","Driver":"local"}`))
		default:
			w.WriteHeader(500)
			_, _ = w.Write([]byte(`{"message":"association unavailable"}`))
		}
	})
	if _, err := m.ListVolumes(context.Background()); err == nil {
		t.Fatal("association error became empty used_by")
	}
	if err := m.RemoveVolume(context.Background(), "data", true); err == nil {
		t.Fatal("removal accepted without association check")
	}
	if removed {
		t.Fatal("destructive request after association error")
	}
}
func TestUnavailableStatsAreNotZeroSamples(t *testing.T) {
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/containers/json") {
			json.NewEncoder(w).Encode([]types.Container{{ID: "fixture", State: "running"}})
			return
		}
		w.WriteHeader(500)
		_, _ = w.Write([]byte(`{"message":"stats unavailable"}`))
	})
	s := m.AggregateStats(context.Background())
	if s.Available || s.CPUPercent != nil || s.MemBytes != nil {
		t.Fatalf("fabricated aggregate: %+v", s)
	}
}
func TestCleanupVolumesUsesConfirmedNamesAndProtectedNames(t *testing.T) {
	var removed []string
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		if strings.Contains(r.URL.Path, "dockerman-self-update") {
			w.WriteHeader(404)
			_, _ = w.Write([]byte(`{"message":"not found"}`))
			return
		}
		switch {
		case strings.HasSuffix(r.URL.Path, "/containers/json"), strings.HasSuffix(r.URL.Path, "/images/json"), strings.HasSuffix(r.URL.Path, "/networks"):
			_, _ = w.Write([]byte(`[]`))
		case strings.HasSuffix(r.URL.Path, "/system/df"):
			_, _ = w.Write([]byte(`{"LayersSize":0,"Images":[],"Containers":[],"Volumes":[],"BuildCache":[]}`))
		case strings.HasSuffix(r.URL.Path, "/volumes"):
			_, _ = w.Write([]byte(`{"Volumes":[{"Name":"confirmed","Driver":"local"},{"Name":"new-after-preview","Driver":"local"}]}`))
		case r.Method == http.MethodDelete && strings.HasSuffix(r.URL.Path, "/volumes/confirmed"):
			if r.URL.Query().Get("force") == "1" || r.URL.Query().Get("force") == "true" {
				t.Error("volume force removal enabled")
			}
			removed = append(removed, "confirmed")
			w.WriteHeader(http.StatusNoContent)
		default:
			t.Error("unexpected request " + r.Method + " " + r.URL.Path)
			w.WriteHeader(500)
		}
	})
	if err := m.CleanupRunSnapshot(context.Background(), []string{"volumes"}, []CleanupTarget{{Category: "volumes", ID: "confirmed"}}, func(string) {}); err != nil {
		t.Fatal(err)
	}
	if len(removed) != 1 || removed[0] != "confirmed" {
		t.Fatalf("volume deletion exceeded confirmed snapshot: %v", removed)
	}
	for _, name := range []string{"dockerman", "dockerman-self-update", "dockerman-rollback-abcdef012345"} {
		if !m.isProtected(ContainerRow{Name: name}) {
			t.Fatal("unprotected " + name)
		}
	}
}
func TestCleanupBlockedWhileHelperRuns(t *testing.T) {
	f, c := newSelfUpdateDocker(t)
	f.addHelper()
	m := &Manager{cli: c}
	if err := m.CleanupRun(context.Background(), []string{"networks"}, func(string) {}); err == nil {
		t.Fatal("cleanup overlapped update helper")
	}
}
func TestImageLabelsRedactCredentials(t *testing.T) {
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		json.NewEncoder(w).Encode(types.ImageInspect{Config: &container.Config{Labels: map[string]string{"API_KEY": "fixture-secret", "title": "manager"}}})
	})
	labels, err := m.ImageLabels(context.Background(), "fixture")
	if err != nil {
		t.Fatal(err)
	}
	if labels["API_KEY"] != "***" || labels["title"] != "manager" {
		t.Fatal(labels)
	}
}
func TestRemoveImageRefusesImagesStillInUse(t *testing.T) {
	id := "sha256:" + strings.Repeat("a", 64)
	removed := false
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/images/json"):
			json.NewEncoder(w).Encode([]image.Summary{{ID: id, RepoTags: []string{""}, Size: 10}})
		case strings.HasSuffix(r.URL.Path, "/containers/json"):
			json.NewEncoder(w).Encode([]types.Container{
				{ID: "c1", Names: []string{"/dockerman"}, ImageID: id},
				{ID: "c2", Names: []string{"/dockerman-self-update"}, ImageID: id},
			})
		case r.Method == "DELETE":
			removed = true
			w.WriteHeader(http.StatusNoContent)
		default:
			w.WriteHeader(http.StatusInternalServerError)
		}
	})
	rows, err := m.ListImages(context.Background())
	if err != nil || len(rows) != 1 || !rows[0].Dangling || !rows[0].Used || len(rows[0].ContainerNames) != 2 {
		t.Fatalf("blank tag not reported as dangling and in use: %+v %v", rows, err)
	}
	_, err = m.RemoveImage(context.Background(), id, true)
	if err == nil || !strings.Contains(err.Error(), "dockerman-self-update") {
		t.Fatalf("in-use image removal was allowed or unnamed: %v", err)
	}
	if removed {
		t.Fatal("docker delete ran for an image still in use")
	}
}

func TestCleanupRunSnapshotDeletesThreeImagesDespiteTwentyTwoDeleteRecords(t *testing.T) {
	ids := []string{
		"sha256:" + strings.Repeat("a", 64),
		"sha256:" + strings.Repeat("b", 64),
		"sha256:" + strings.Repeat("c", 64),
	}
	deleteIDs := []string{}
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.Contains(r.URL.Path, "dockerman-self-update"):
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"message":"not found"}`))
		case strings.HasSuffix(r.URL.Path, "/containers/json"):
			_, _ = w.Write([]byte(`[]`))
		case strings.HasSuffix(r.URL.Path, "/images/json"):
			images := make([]image.Summary, 0, len(ids))
			for i, id := range ids {
				images = append(images, image.Summary{ID: id, RepoTags: []string{"fixture:" + string(rune('a'+i))}, Size: 100, Containers: -1})
			}
			_ = json.NewEncoder(w).Encode(images)
		case strings.HasSuffix(r.URL.Path, "/system/df"):
			_, _ = w.Write([]byte(`{"LayersSize":0,"Images":[],"Containers":[],"Volumes":[],"BuildCache":[]}`))
		case strings.HasSuffix(r.URL.Path, "/networks"):
			_, _ = w.Write([]byte(`[]`))
		case strings.HasSuffix(r.URL.Path, "/volumes"):
			_, _ = w.Write([]byte(`{"Volumes":[]}`))
		case r.Method == http.MethodDelete && strings.Contains(r.URL.Path, "/images/"):
			id := strings.TrimPrefix(r.URL.Path, "/v1.47/images/")
			deleteIDs = append(deleteIDs, id)
			records := make([]image.DeleteResponse, 22)
			records[0] = image.DeleteResponse{Deleted: id}
			for i := 1; i < len(records); i++ {
				records[i] = image.DeleteResponse{Deleted: "sha256:" + strings.Repeat(string(rune('d'+i%20)), 64)}
			}
			_ = json.NewEncoder(w).Encode(records)
		default:
			t.Errorf("unexpected Docker request %s %s", r.Method, r.URL.String())
			w.WriteHeader(http.StatusInternalServerError)
		}
	})
	preview, err := m.CleanupPreview(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	category := findCleanupCategory(t, preview, "unused_images")
	if category.Candidates != 3 || len(category.Objects) != 3 {
		t.Fatalf("preview candidates = %d, objects = %d", category.Candidates, len(category.Objects))
	}
	targets := make([]CleanupTarget, 0, 3)
	for _, object := range category.Objects {
		targets = append(targets, CleanupTarget{Category: "unused_images", ID: object.ID})
	}
	var logs []string
	if err := m.CleanupRunSnapshot(context.Background(), []string{"unused_images"}, targets, func(line string) { logs = append(logs, line) }); err != nil {
		t.Fatal(err)
	}
	if len(deleteIDs) != 3 {
		t.Fatalf("Docker deleted %d image IDs, want 3: %v", len(deleteIDs), deleteIDs)
	}
	for i, id := range ids {
		if deleteIDs[i] != id {
			t.Fatalf("delete[%d] = %q, want %q", i, deleteIDs[i], id)
		}
	}
	joined := strings.Join(logs, "\n")
	if !strings.Contains(joined, "合计已删除 3 个对象，其中镜像 3 个") {
		t.Fatalf("count is not based on unique confirmed image IDs:\n%s", joined)
	}
	if got := strings.Count(joined, "已删除 image ·"); got != 3 {
		t.Fatalf("per-object success log count = %d, want 3", got)
	}
}

func TestCleanupRunSnapshotSkipsImageThatBecameReferenced(t *testing.T) {
	idFree := "sha256:" + strings.Repeat("e", 64)
	idUsed := "sha256:" + strings.Repeat("f", 64)
	containerListCalls, deleteCount := 0, 0
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.Contains(r.URL.Path, "dockerman-self-update"):
			w.WriteHeader(http.StatusNotFound)
			_, _ = w.Write([]byte(`{"message":"not found"}`))
		case strings.HasSuffix(r.URL.Path, "/containers/json"):
			if r.URL.Query().Get("size") == "1" || r.URL.Query().Get("size") == "true" {
				containerListCalls++
			}
			if containerListCalls >= 2 {
				_ = json.NewEncoder(w).Encode([]types.Container{{ID: "live", Names: []string{"/app"}, ImageID: idUsed, State: "running"}})
				return
			}
			_, _ = w.Write([]byte(`[]`))
		case strings.HasSuffix(r.URL.Path, "/images/json"):
			_ = json.NewEncoder(w).Encode([]image.Summary{{ID: idFree, RepoTags: []string{"fixture:free"}, Size: 10, Containers: -1}, {ID: idUsed, RepoTags: []string{"fixture:used"}, Size: 10, Containers: -1}})
		case strings.HasSuffix(r.URL.Path, "/system/df"):
			_, _ = w.Write([]byte(`{"LayersSize":0,"Images":[],"Containers":[],"Volumes":[],"BuildCache":[]}`))
		case strings.HasSuffix(r.URL.Path, "/networks"):
			_, _ = w.Write([]byte(`[]`))
		case strings.HasSuffix(r.URL.Path, "/volumes"):
			_, _ = w.Write([]byte(`{"Volumes":[]}`))
		case r.Method == http.MethodDelete && strings.Contains(r.URL.Path, "/images/"):
			deleteCount++
			_, _ = w.Write([]byte(`[ {"Deleted":"` + idFree + `"} ]`))
		default:
			t.Errorf("unexpected Docker request %s %s", r.Method, r.URL.String())
			w.WriteHeader(http.StatusInternalServerError)
		}
	})
	oldPreview, err := m.CleanupPreview(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	oldCategory := findCleanupCategory(t, oldPreview, "unused_images")
	targets := make([]CleanupTarget, 0, len(oldCategory.Objects))
	for _, object := range oldCategory.Objects {
		targets = append(targets, CleanupTarget{Category: "unused_images", ID: object.ID})
	}
	if len(targets) != 2 {
		t.Fatalf("initial preview targets = %d, want 2", len(targets))
	}
	if err := m.CleanupRunSnapshot(context.Background(), []string{"unused_images"}, targets, func(string) {}); err != nil {
		t.Fatal(err)
	}
	if deleteCount != 1 {
		t.Fatalf("deleted %d images after one became referenced, want only the still-unused image", deleteCount)
	}
}

func findCleanupCategory(t *testing.T, categories []CleanupCategory, value string) CleanupCategory {
	t.Helper()
	for _, category := range categories {
		if category.Value == value {
			return category
		}
	}
	t.Fatalf("cleanup category %q missing", value)
	return CleanupCategory{}
}
