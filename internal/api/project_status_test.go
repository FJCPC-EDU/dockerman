package api

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"dockerman/internal/compose"
	"dockerman/internal/docker"
)

func TestProjectStatusSnapshot(t *testing.T) {
	calls := 0
	list := func(context.Context) ([]docker.ContainerRow, error) {
		calls++
		if calls == 1 {
			return nil, errors.New("offline")
		}
		return []docker.ContainerRow{
			{Project: "a", State: "running"}, {Project: "a", State: "exited"},
			{Project: "ab", State: "running"}, {Project: "paused", State: "paused"},
		}, nil
	}
	ctx := context.Background()
	offline := &projectStatusAdapter{list: list}
	for _, name := range []string{"a", "ab"} {
		if got := offline.ProjectStatus(ctx, name); got.Status != "unknown" {
			t.Fatalf("offline %s: %+v", name, got)
		}
	}
	fresh := &projectStatusAdapter{list: list}
	for name, want := range map[string]compose.StatusInfo{
		"a":       {Status: "partial", Running: 1, Total: 2},
		"ab":      {Status: "running", Running: 1, Total: 1},
		"paused":  {Status: "stopped", Total: 1},
		"missing": {Status: "stopped"},
	} {
		if got := fresh.ProjectStatus(ctx, name); got != want {
			t.Fatalf("%s: %+v, want %+v", name, got, want)
		}
	}
	if calls != 2 {
		t.Fatalf("got %d inventory reads across two scans", calls)
	}
}

// Measure complete per-scan indexing and lookup, excluding Engine I/O.
func BenchmarkProjectStatus(b *testing.B) {
	ctx := context.Background()
	for _, n := range []int{100, 1000} {
		rows := make([]docker.ContainerRow, 0, n*3)
		names := make([]string, n)
		for i := range names {
			names[i] = fmt.Sprintf("project-%04d", i)
			for j := 0; j < 3; j++ {
				rows = append(rows, docker.ContainerRow{Project: names[i], State: "running"})
			}
		}
		list := func(context.Context) ([]docker.ContainerRow, error) { return rows, nil }
		b.Run(fmt.Sprintf("linear/%d", n), func(b *testing.B) {
			for i := 0; i < b.N; i++ {
				for _, name := range names {
					running, total := 0, 0
					for _, r := range rows {
						if r.Project == name {
							total++
							if r.State == "running" {
								running++
							}
						}
					}
					if running != 3 || total != 3 {
						b.Fatal(name)
					}
				}
			}
		})
		b.Run(fmt.Sprintf("indexed/%d", n), func(b *testing.B) {
			for i := 0; i < b.N; i++ {
				snapshot := &projectStatusAdapter{list: list}
				for _, name := range names {
					st := snapshot.ProjectStatus(ctx, name)
					if st.Running != 3 || st.Total != 3 {
						b.Fatal(name)
					}
				}
			}
		})
	}
}
