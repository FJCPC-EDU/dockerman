package api

import (
	"reflect"
	"strings"
	"testing"
)

func TestServiceImageRefsExcludeBuildOnly(t *testing.T) {
	refs, err := serviceImageRefs(strings.NewReader(`{"services":{
		"web":{"build":{"context":"."}},"db":{"image":"postgres:16"},
		"proxy":{"image":"nginx"},"duplicate":{"image":"docker.io/library/nginx:latest"}
	}}`))
	want := []string{"docker.io/library/nginx:latest", "docker.io/library/postgres:16"}
	if err != nil || !reflect.DeepEqual(refs, want) || !reflect.DeepEqual(refsToPull(refs, nil, nil), want) {
		t.Fatalf("force update refs %v, err %v", refs, err)
	}
	for _, invalid := range []string{`{}`, `{"services":`, `{"services":{}} {}`} {
		if _, err := serviceImageRefs(strings.NewReader(invalid)); err == nil {
			t.Fatal("accepted invalid configuration")
		}
	}
}

func TestRefsToPullKeepsOnlyChangedImages(t *testing.T) {
	refs := []string{
		"docker.io/library/nginx:1.25",
		"docker.io/library/redis:7.2",
		"docker.io/library/postgres:16",
		"desktop_deploy_web", // Compose build name: never pullable
	}
	local := map[string]string{
		"docker.io/library/nginx:1.25":  "sha256:aaa", // running as-is
		"docker.io/library/redis:7.2":   "sha256:bbb", // local tag exists but is not what runs
		"docker.io/library/postgres:16": "sha256:ccc",
		"docker.io/library/alpine:3.20": "sha256:ddd",
	}
	previous := []string{"sha256:aaa", "sha256:ccc"}

	got := refsToPull(refs, previous, local)
	want := []string{"docker.io/library/redis:7.2"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("pulled %v, want only the changed references %v", got, want)
	}
}

func TestRefsToPullAlwaysRefetchesMovingTags(t *testing.T) {
	// 鏃ч€昏緫鍙湅 ":latest"锛屾妸 :daily 涔嬬被绉诲姩鏍囩褰撴垚鍥哄畾鐗堟湰锛屽己鍒舵洿鏂版椂鏍规湰涓嶆媺鍙栥€?	refs := []string{
		"ghcr.io/wjma-git/dockerman:latest",
		"ghcr.io/yetone/magpie:daily",
		"ghcr.io/wjma-git/other:1.2",
		"ghcr.io/wjma-git/pinned@sha256:abc",
	}
	local := map[string]string{
		"ghcr.io/wjma-git/dockerman:latest":  "sha256:aaa",
		"ghcr.io/yetone/magpie:daily":        "sha256:bbb",
		"ghcr.io/wjma-git/other:1.2":         "sha256:ccc",
		"ghcr.io/wjma-git/pinned@sha256:abc": "sha256:ddd",
	}
	previous := []string{"sha256:aaa", "sha256:bbb", "sha256:ccc", "sha256:ddd"}

	got := refsToPull(refs, previous, local)
	want := []string{"ghcr.io/wjma-git/dockerman:latest", "ghcr.io/yetone/magpie:daily"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("pulled %v, want the moving tags %v", got, want)
	}
}

func TestIsPinnedRef(t *testing.T) {
	for _, ref := range []string{"nginx:1.25", "postgres:16", "nginx:v2", "nginx:16-alpine", "nginx@sha256:deadbeef"} {
		if !isPinnedRef(ref) {
			t.Errorf("%s 搴旇涓哄浐瀹氬紩鐢?, ref)
		}
	}
	for _, ref := range []string{"nginx", "nginx:latest", "magpie:daily", "x:edge", "x:nightly", "x:main", ""} {
		if isPinnedRef(ref) {
			t.Errorf("%s 涓嶅簲瑙嗕负鍥哄畾寮曠敤", ref)
		}
	}
}

func TestRefsToPullWithoutDeploymentPullsEverythingPullable(t *testing.T) {
	refs := []string{"docker.io/library/nginx:1.25", "desktop_deploy_web"}
	got := refsToPull(refs, nil, nil)
	if !reflect.DeepEqual(got, []string{"docker.io/library/nginx:1.25"}) {
		t.Fatalf("first deployment pulled %v", got)
	}
}
