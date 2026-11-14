package docker

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/docker/docker/api/types"
)

func TestRemoveReplacedImagesOnlyUnusedPreviousIDs(t *testing.T) {
	old := "sha256:" + strings.Repeat("a", 64)
	for _, mode := range []string{"unused", "running", "stopped", "association-error", "delete-conflict", "already-gone"} {
		t.Run(mode, func(t *testing.T) {
			deleted, listed := 0, 0
			m := dockerHTTPFixture(t, func(w http.ResponseWriter, r *http.Request) {
				if strings.HasSuffix(r.URL.Path, "/containers/json") {
					listed++
					if r.URL.Query().Get("all") != "1" {
						t.Fatal("stopped container references were omitted")
					}
					if mode == "association-error" {
						w.WriteHeader(500)
						w.Write([]byte(`{"message":"lookup failed token=fixture-secret"}`))
						return
					}
					rows := []types.Container{}
					if mode == "running" || mode == "stopped" {
						rows = append(rows, types.Container{ImageID: old, State: mode})
					}
					json.NewEncoder(w).Encode(rows)
					return
				}
				if r.Method != "DELETE" || !strings.HasSuffix(r.URL.Path, "/images/"+old) {
					t.Fatalf("unexpected operation %s %s", r.Method, r.URL.Path)
				}
				deleted++
				if r.URL.Query().Get("force") != "" || r.URL.Query().Get("noprune") != "1" {
					t.Fatal("deletion was forced or pruned unrelated parents")
				}
				if mode == "delete-conflict" || mode == "already-gone" {
					code := 409
					if mode == "already-gone" {
						code = 404
					}
					w.WriteHeader(code)
					w.Write([]byte(`{"message":"conflict token=fixture-secret"}`))
					return
				}
				w.Write([]byte(`[{"Deleted":"` + old + `"}]`))
			})
			logs := ""
			m.RemoveReplacedImages(context.Background(), []string{old, old, "latest", "invalid"}, func(line string) { logs += line })
			want := 1
			if mode == "running" || mode == "stopped" || mode == "association-error" {
				want = 0
			}
			if deleted != want || listed != 1 || strings.Contains(logs, "fixture-secret") {
				t.Fatalf("unsafe cleanup deleted=%d listed=%d logs=%s", deleted, listed, logs)
			}
		})
	}
}
