package docker

import (
	"context"
	"encoding/json"
	"github.com/docker/docker/api/types"
	"github.com/docker/docker/api/types/container"
	"github.com/docker/docker/api/types/filters"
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
func TestCleanupVolumesUsesExplicitAllAndProtectedNames(t *testing.T) {
	called := false
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "dockerman-self-update") {
			w.WriteHeader(404)
			_, _ = w.Write([]byte(`{"message":"not found"}`))
			return
		}
		if strings.HasSuffix(r.URL.Path, "/volumes/prune") {
			called = true
			parsed, err := filters.FromJSON(r.URL.Query().Get("filters"))
			if err != nil {
				t.Error(err)
			}
			if all := parsed.Get("all"); len(all) != 1 || all[0] != "true" {
				t.Error("named volumes were silently skipped", parsed)
			}
			_, _ = w.Write([]byte(`{"VolumesDeleted":[],"SpaceReclaimed":0}`))
			return
		}
		t.Error("unexpected mutation " + r.Method + " " + r.URL.Path)
		w.WriteHeader(500)
	})
	if err := m.CleanupRun(context.Background(), []string{"volumes"}, func(string) {}); err != nil {
		t.Fatal(err)
	}
	if !called {
		t.Fatal("volume category not executed")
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