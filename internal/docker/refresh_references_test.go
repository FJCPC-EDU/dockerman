package docker

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/docker/docker/api/types"
	"github.com/docker/docker/api/types/image"
)

func TestRefreshReferencesRechecksDeploymentAndPersistsWithoutOtherRegistryRequests(t *testing.T) {
	platform, _ := engineRegistryPlatform("linux", "amd64")
	remote := makeRegistryTestImage(t, platform, "replacement")
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.Contains(r.URL.Path, "/library/alpine/") {
			t.Errorf("refresh touched an unrelated registry repository %s", r.URL.Path)
		}
		if strings.Contains(r.URL.Path, "/blobs/") {
			writeRegistryTestBody(w, ociConfig, remote.config)
		} else {
			writeRegistryTestBody(w, ociManifest, remote.manifest)
		}
	}))
	defer server.Close()
	f, manager := newScannerDocker(t)
	old := "sha256:" + strings.Repeat("a", 64)
	f.images = []image.Summary{{ID: remote.configID, RepoTags: []string{"alpine:latest"}}, {ID: old, RepoTags: []string{"unrelated:latest"}}}
	f.containers = []types.Container{{ID: "app", Image: "alpine:latest", ImageID: old}}
	db := newScannerDB(t)
	s := NewUpdateScanner(manager, db)
	setScannerMirrors(t, s, server.URL)
	other := ImageUpdateResult{Ref: "docker.io/library/unrelated:latest", Status: "unknown", CheckedAt: 17, Error: "prior unavailable"}
	s.state.Results = append(s.state.Results, other)
	if err := s.RefreshReferences(context.Background(), []string{"alpine"}, nil); err != nil {
		t.Fatal(err)
	}
	before := scannerResult(t, s.State(), "docker.io/library/alpine:latest")
	if before.UpdateAvailable == nil || !*before.UpdateAvailable {
		t.Fatalf("old deployment was lost: %+v", before)
	}
	f.mu.Lock()
	f.containers[0].ImageID = remote.configID
	f.mu.Unlock()
	if err := s.RefreshReferences(context.Background(), []string{"alpine"}, nil); err != nil {
		t.Fatal(err)
	}
	after := scannerResult(t, NewUpdateScanner(manager, db).State(), "docker.io/library/alpine:latest")
	if after.Status != "current" || after.UpdateAvailable == nil || *after.UpdateAvailable || after.ImageID != remote.configID {
		t.Fatalf("successful replacement kept a stale update flag: %+v", after)
	}
	untouched := scannerResult(t, s.State(), other.Ref)
	if untouched != other {
		t.Fatalf("targeted refresh changed another reference: %+v", untouched)
	}
}
