package docker

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/docker/docker/api/types"
	"github.com/docker/docker/api/types/image"
)

func TestImageUseCountsActualIDsIncludingStoppedContainers(t *testing.T) {
	oldID, newID := "sha256:"+strings.Repeat("a", 64), "sha256:"+strings.Repeat("b", 64)
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		switch {
		case strings.HasSuffix(r.URL.Path, "/images/json"):
			json.NewEncoder(w).Encode([]image.Summary{{ID: oldID, RepoTags: []string{"demo:previous"}, Containers: -1}, {ID: newID, RepoTags: []string{"demo:latest"}, Containers: -1}})
		case strings.HasSuffix(r.URL.Path, "/containers/json"):
			json.NewEncoder(w).Encode([]types.Container{{ID: "one", Image: "demo:latest", ImageID: oldID, State: "running"}, {ID: "two", Image: "demo:latest", ImageID: oldID, State: "exited"}})
		default:
			t.Errorf("unexpected request %s", r.URL.Path)
			w.WriteHeader(500)
		}
	})
	rows, err := m.ListImages(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 2 || !rows[0].Used || rows[0].Containers != 2 || rows[1].Used || rows[1].Containers != 0 {
		t.Fatalf("wrong image use: %#v", rows)
	}
	_, related, err := m.ImageDetail(context.Background(), "demo:latest")
	if err != nil || len(related) != 0 {
		t.Fatalf("tag was mistaken for the image actually deployed: %v %v", related, err)
	}
}

func TestImageUseAssociationFailureIsAnError(t *testing.T) {
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if strings.HasSuffix(r.URL.Path, "/images/json") {
			json.NewEncoder(w).Encode([]image.Summary{{ID: "image", Containers: -1}})
			return
		}
		w.WriteHeader(500)
		w.Write([]byte(`{"message":"container list unavailable"}`))
	})
	if _, err := m.ListImages(context.Background()); err == nil {
		t.Fatal("missing references were rendered as all unused")
	}
}

func TestCleanupIncludesDetailsAndInspectsNetworkEndpoints(t *testing.T) {
	used := "sha256:" + strings.Repeat("a", 64)
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			t.Errorf("preview made a destructive request %s", r.Method)
		}
		var body string
		switch {
		case strings.HasSuffix(r.URL.Path, "/containers/json"):
			body = `[{"Id":"self","Names":["/dockerman"],"ImageID":"` + used + `","State":"exited","SizeRw":11,"Labels":{"com.docker.compose.project":"dockerman"}},` +
				`{"Id":"stopped","Names":["/demo-stopped"],"ImageID":"` + used + `","State":"exited","SizeRw":123,"Mounts":[{"Type":"volume","Name":"used-data"}]}]`
		case strings.HasSuffix(r.URL.Path, "/images/json"):
			body = `[{"Id":"` + used + `","RepoTags":["demo:used"],"Size":900,"Containers":-1},{"Id":"free-image","RepoTags":["demo:free"],"Size":200,"Containers":-1},{"Id":"dangling","RepoTags":[],"Size":100,"Containers":-1}]`
		case strings.HasSuffix(r.URL.Path, "/system/df"):
			body = `{"BuildCache":[{"ID":"cache-free","Description":"stage layer","Size":50,"InUse":false},{"ID":"cache-busy","Size":100,"InUse":true}],"Volumes":[{"Name":"free-data","UsageData":{"Size":88,"RefCount":0}}]}`
		case strings.HasSuffix(r.URL.Path, "/networks"):
			body = `[{"Id":"busy-net","Name":"busy"},{"Id":"free-net","Name":"free"},{"Id":"builtin","Name":"bridge"}]`
		case strings.HasSuffix(r.URL.Path, "/networks/busy-net"):
			body = `{"Id":"busy-net","Name":"busy","Containers":{"stopped":{"Name":"demo-stopped"}}}`
		case strings.HasSuffix(r.URL.Path, "/networks/free-net"):
			body = `{"Id":"free-net","Name":"free","Containers":{}}`
		case strings.HasSuffix(r.URL.Path, "/volumes"):
			body = `{"Volumes":[{"Name":"used-data","Driver":"local"},{"Name":"free-data","Driver":"local"}]}`
		default:
			t.Errorf("unexpected request %s", r.URL.Path)
			w.WriteHeader(500)
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(body))
	})
	cats, err := m.CleanupPreview(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	by := map[string]CleanupCategory{}
	for _, cat := range cats {
		by[cat.Value] = cat
		if !cat.Available {
			t.Fatalf("probe failed: %#v", cat)
		}
	}
	if cat := by["containers"]; cat.Candidates != 1 || cat.Objects[0].Name != "demo-stopped" || *cat.Objects[0].Size != 123 {
		t.Fatalf("wrong containers: %#v", cat)
	}
	if cat := by["unused_images"]; cat.Candidates != 2 {
		t.Fatalf("used image became reclaimable: %#v", cat)
	}
	if cat := by["dangling_images"]; cat.Candidates != 1 {
		t.Fatalf("dangling list missing: %#v", cat)
	}
	if cat := by["build_cache"]; cat.Candidates != 1 || cat.Objects[0].ID != "cache-free" {
		t.Fatalf("busy cache included: %#v", cat)
	}
	if cat := by["networks"]; cat.Candidates != 1 || cat.Objects[0].ID != "free-net" {
		t.Fatalf("NetworkList omitted endpoints were trusted: %#v", cat)
	}
	if cat := by["volumes"]; cat.Candidates != 1 || cat.Objects[0].Name != "free-data" || cat.Default || *cat.Objects[0].Size != 88 {
		t.Fatalf("wrong volume preview: %#v", cat)
	}
}

func TestDaemonProxyCredentialsAreNeverReturned(t *testing.T) {
	m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte(`{"HTTPProxy":"http://name:secret@proxy.example:8080","HTTPSProxy":"http://proxy.example:8080","RegistryConfig":{"Mirrors":["https://mirror.example/"]}}`))
	})
	out, err := m.DaemonSettings(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(out.HTTPProxy, "secret") || strings.Contains(out.HTTPProxy, "name") || len(out.RegistryMirrors) != 1 {
		t.Fatalf("credentials escaped: %#v", out)
	}
}
