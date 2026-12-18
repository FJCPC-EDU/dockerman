package api

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"dockerman/internal/compose"
	"dockerman/internal/docker"
)

func TestHostPercentUsesHostCapacityNotContainerLimits(t *testing.T) {
	cpu, mem, limits := 250.0, uint64(2<<30), uint64(30<<30)
	stats := hostStatsMap(docker.StatsView{Available: true, CPUPercent: &cpu, MemBytes: &mem, MemLimit: &limits},
		docker.Conn{HostCPUs: 8, HostMemory: 16 << 30})
	if stats["host_cpu_percent"] != 31.25 || stats["cpu_cores_used"] != 2.5 || stats["host_mem_percent"] != 12.5 {
		t.Fatalf("wrong host denominator: %#v", stats)
	}
	for _, missing := range []docker.Conn{{}, {HostCPUs: 0, HostMemory: -1}} {
		unknown := hostStatsMap(docker.StatsView{Available: true, CPUPercent: &cpu, MemBytes: &mem}, missing)
		if unknown["host_cpu_percent"] != nil || unknown["host_mem_percent"] != nil {
			t.Fatalf("unknown capacity was fabricated: %#v", unknown)
		}
	}
	unavailable := hostStatsMap(docker.StatsView{Available: false, CPUPercent: &cpu, MemBytes: &mem}, docker.Conn{HostCPUs: 8, HostMemory: 16 << 30})
	if unavailable["host_cpu_percent"] != nil || unavailable["host_mem_percent"] != nil {
		t.Fatal("failed sample became a host percentage")
	}
}

func TestDashboardCacheDoesNotTouchDockerOrMutateSnapshot(t *testing.T) {
	ready := make(chan struct{})
	close(ready)
	s := &Server{dashboardStarted: true, dashboardReady: ready, dashboardCtx: context.Background(), dashboardWake: make(chan struct{}, 1),
		dashboardCache: map[string]any{"generated_at": int64(42), "images": 7}, dashboardAt: time.Now()}
	start := time.Now()
	for i := 0; i < 100; i++ {
		w := httptest.NewRecorder()
		s.handleDashboard(w, httptest.NewRequest("GET", "/api/dashboard", nil))
		var out map[string]any
		if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil {
			t.Fatal(err)
		}
		if out["images"] != float64(7) || out["cached"] != true || out["refreshing"] != false {
			t.Fatalf("wrong cache: %v", out)
		}
	}
	if _, leaked := s.dashboardCache["cached"]; leaked {
		t.Fatal("response metadata mutated the shared snapshot")
	}
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Fatalf("cached requests were unexpectedly slow: %s", elapsed)
	}
	s.dashboardAt = time.Now().Add(-time.Minute)
	w := httptest.NewRecorder()
	s.handleDashboard(w, httptest.NewRequest("GET", "/api/dashboard", nil))
	if len(s.dashboardWake) != 1 {
		t.Fatal("stale snapshot did not request a background refresh")
	}
}

func TestProjectUpdateAnyChangedUnknownAndPinned(t *testing.T) {
	current, changed := false, true
	refs := projectImageRefs{Refs: []string{"docker.io/library/a:latest", "ghcr.io/team/b:main"}}
	results := map[string]docker.ImageUpdateResult{
		refs.Refs[0]: {Ref: refs.Refs[0], Status: "current", UpdateAvailable: &current},
		refs.Refs[1]: {Ref: refs.Refs[1], Status: "update", UpdateAvailable: &changed},
	}
	available := projectUpdate(refs, results)["update_available"].(*bool)
	if available == nil || !*available {
		t.Fatal("one changed image did not mark its project")
	}
	delete(results, refs.Refs[1])
	if projectUpdate(refs, results)["update_available"] != (*bool)(nil) {
		t.Fatal("unknown image was treated as current")
	}
	results[refs.Refs[1]] = docker.ImageUpdateResult{Ref: refs.Refs[1], Status: "pinned"}
	available = projectUpdate(refs, results)["update_available"].(*bool)
	if available == nil || *available {
		t.Fatal("pinned digest was treated as an unknown mutable tag")
	}
	if canonicalImageRef("alpine") != "docker.io/library/alpine:latest" {
		t.Fatal("familiar names not normalized")
	}
}

func TestCanonicalProjectImageReferencesMatchScanner(t *testing.T) {
	digest := "sha256:" + strings.Repeat("a", 64)
	for input, want := range map[string]string{
		"alpine":                           "docker.io/library/alpine:latest",
		"registry-1.docker.io/alpine:main": "docker.io/library/alpine:main",
		"REGISTRY-1.DOCKER.IO/library/alpine:main": "docker.io/library/alpine:main",
		"GHCR.IO/owner/app:Main":                   "ghcr.io/owner/app:Main",
		"alpine:latest@" + digest:                  "docker.io/library/alpine@" + digest,
		"localhost:5000/app:main@" + digest:        "localhost:5000/app@" + digest,
	} {
		if got := canonicalImageRef(input); got != want {
			t.Errorf("canonical %q = %q, want %q", input, got, want)
		}
	}
}

func TestProjectRefreshBeforeFirstScan(t *testing.T) {
	s := &Server{}
	s.invalidateProjectImages("demo")
	version := s.projectRefsVersion
	s.cacheProjectRefresh(version, "demo", []string{"docker.io/library/alpine:latest"})
	if len(s.projectRefs["demo"].Refs) != 1 {
		t.Fatal("first deployment did not populate the image cache")
	}
	s.invalidateProjectImages("demo")
	s.cacheProjectRefresh(version, "demo", []string{"stale"})
	if _, ok := s.projectRefs["demo"]; ok {
		t.Fatal("stale deployment overwrote invalidation")
	}
}

func TestProjectImageCacheInvalidationRejectsStaleScan(t *testing.T) {
	old := projectImageRefs{Refs: []string{"docker.io/library/alpine:latest"}}
	s := &Server{projectRefs: map[string]projectImageRefs{"demo": old, "other": old}}
	s.invalidateProjectImages("demo")
	if _, ok := s.projectRefs["demo"]; ok || len(s.projectRefs["other"].Refs) != 1 {
		t.Fatal("invalidation did not clear just the changed project")
	}
	s.cacheProjectImages(0, map[string]projectImageRefs{"demo": old})
	if _, ok := s.projectRefs["demo"]; ok || len(s.projectRefs["other"].Refs) != 1 {
		t.Fatal("an in-flight old CLI result resurrected the previous association")
	}
	fresh := projectImageRefs{Refs: []string{"docker.io/library/busybox:latest"}}
	s.cacheProjectImages(s.projectRefsVersion, map[string]projectImageRefs{"demo": fresh})
	if s.projectRefs["demo"].Refs[0] != fresh.Refs[0] {
		t.Fatal("fresh scan did not restore the new association")
	}
}

func TestKnownSelfProjectUsesDedicatedUpdate(t *testing.T) {
	s := &Server{}
	if err := s.protectSelfProject(context.Background(), compose.Files{Project: "dockerman"}, "other-directory"); err == nil {
		t.Fatal("ordinary Compose update could replace the HTTP server itself")
	}
}

func TestProjectLocalImageResultsRejectsRemovedTagsAndRepointedIDs(t *testing.T) {
	oldID, currentID := "sha256:"+strings.Repeat("a", 64), "sha256:"+strings.Repeat("b", 64)
	untracked := false
	results := []docker.ImageUpdateResult{
		{Ref: "ghcr.nju.edu.cn/team/app:latest", ImageID: oldID},
		{Ref: "ghcr.io/team/app:latest", ImageID: oldID},
		{Ref: "alpine:latest", ImageID: currentID},
		{Ref: "ghcr.io/team/history:latest", ImageID: currentID, Tracked: &untracked},
		{Ref: oldID, ImageID: oldID},
	}
	images := []docker.ImageRow{
		{ID: currentID, RepoTags: []string{"ghcr.io/team/app:latest", "docker.io/library/alpine:latest", "ghcr.io/team/history:latest"}},
		{ID: oldID, Dangling: true},
	}
	got := projectLocalImageResults(results, images)
	if len(got) != 2 || got[0].Ref != "alpine:latest" || got[1].Ref != oldID {
		t.Fatalf("removed/stale/untracked result survived live projection: %+v", got)
	}
	if len(results) != 5 || results[0].Ref != "ghcr.nju.edu.cn/team/app:latest" {
		t.Fatal("projection mutated persisted history")
	}
	if empty := projectLocalImageResults(results, nil); empty == nil || len(empty) != 0 {
		t.Fatalf("empty inventory must produce an empty JSON array: %+v", empty)
	}
}
