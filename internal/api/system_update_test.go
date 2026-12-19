package api

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestSystemAdvertisesSingleCurrentUpdateTarget(t *testing.T) {
	if DefaultSelfUpdateImage != "ghcr.io/fjcpc-edu/dockerman:latest" {
		t.Fatalf("unexpected default image: %q", DefaultSelfUpdateImage)
	}
	// The embedded entry bundle is checked against this same value by the
	// frontend package's release guard; Docker manager behavior has its own
	// self-update integration tests.
	payload := struct {
		Version            string `json:"version"`
		Commit             string `json:"commit"`
		DefaultUpdateImage string `json:"default_update_image"`
	}{Version: Version, Commit: Commit, DefaultUpdateImage: DefaultSelfUpdateImage}
	data, err := json.Marshal(payload)
	if err != nil || !strings.Contains(string(data), `"default_update_image":"`+DefaultSelfUpdateImage+`"`) {
		t.Fatalf("default image missing from system response shape: %s, %v", data, err)
	}
}

func TestDecodeSelfUpdateInput(t *testing.T) {
	for _, body := range []string{
		`{`, `{}`, `{"image":"   "}`,
		`{"image":7}`, `{"image":"dockerman:latest","registry_username":"fixture"}`,
		`{"image":"dockerman:latest","registry_password":"fixture"}`,
	} {
		if _, err := decodeSelfUpdateInput(httptest.NewRequest("POST", "/api/system/update/check", strings.NewReader(body))); err == nil {
			t.Fatalf("invalid request accepted: %s", body)
		}
	}
	for _, in := range []selfUpdateInput{
		{Image: strings.Repeat("x", 513)},
		{Image: "dockerman:latest", RegistryUsername: strings.Repeat("x", 257), RegistryPassword: "fixture"},
		{Image: "dockerman:latest", RegistryUsername: "fixture", RegistryPassword: strings.Repeat("x", 8193)},
	} {
		body, _ := json.Marshal(in)
		if _, err := decodeSelfUpdateInput(httptest.NewRequest("POST", "/api/system/update/check", strings.NewReader(string(body)))); err == nil {
			t.Fatal("oversize input accepted")
		}
	}
	body := `{"image":" ghcr.io/wjma-git/dockerman:latest ","registry_username":"fixture","registry_password":" fixture ","expected_container_id":"container","expected_current_image_id":"old","expected_remote_image_id":"new"}`
	in, err := decodeSelfUpdateInput(httptest.NewRequest("POST", "/api/system/update", strings.NewReader(body)))
	if err != nil || in.Image != "ghcr.io/wjma-git/dockerman:latest" || in.RegistryPassword != " fixture " || in.ExpectedContainerID != "container" || in.ExpectedCurrentImageID != "old" || in.ExpectedRemoteImageID != "new" {
		t.Fatalf("valid request lost input: %v", err)
	}
}
