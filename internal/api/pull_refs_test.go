package api

import (
	"reflect"
	"testing"
)

func TestRefsToPullKeepsOnlyChangedImages(t *testing.T) {
	refs := []string{
		"docker.io/library/nginx:1.25",
		"docker.io/library/redis:7.2",
		"docker.io/library/postgres:16",
		"desktop_deploy_web", // Compose build name: never pullable
	}
	local := map[string]string{
		"docker.io/library/nginx:1.25":   "sha256:aaa", // running as-is
		"docker.io/library/redis:7.2":    "sha256:bbb", // local tag exists but is not what runs
		"docker.io/library/postgres:16":  "sha256:ccc",
		"docker.io/library/alpine:3.20":  "sha256:ddd",
	}
	previous := []string{"sha256:aaa", "sha256:ccc"}

	got := refsToPull(refs, previous, local)
	want := []string{"docker.io/library/redis:7.2"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("pulled %v, want only the changed references %v", got, want)
	}
}

func TestRefsToPullAlwaysRefetchesLatest(t *testing.T) {
	refs := []string{"ghcr.io/wjma-git/dockerman:latest", "ghcr.io/wjma-git/other:1.2"}
	local := map[string]string{
		"ghcr.io/wjma-git/dockerman:latest": "sha256:aaa",
		"ghcr.io/wjma-git/other:1.2":        "sha256:bbb",
	}
	previous := []string{"sha256:aaa", "sha256:bbb"}

	got := refsToPull(refs, previous, local)
	if !reflect.DeepEqual(got, []string{"ghcr.io/wjma-git/dockerman:latest"}) {
		t.Fatalf("pulled %v, want only the moved :latest reference", got)
	}
}

func TestRefsToPullWithoutDeploymentPullsEverythingPullable(t *testing.T) {
	refs := []string{"docker.io/library/nginx:1.25", "desktop_deploy_web"}
	got := refsToPull(refs, nil, nil)
	if !reflect.DeepEqual(got, []string{"docker.io/library/nginx:1.25"}) {
		t.Fatalf("first deployment pulled %v", got)
	}
}