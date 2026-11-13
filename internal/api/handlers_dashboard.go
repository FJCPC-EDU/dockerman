package api

import (
	"context"
	"net/http"
	"time"

	"dockerman/internal/docker"
	"dockerman/internal/store"
)

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"status": "alive", "version": Version, "commit": Commit})
}

func (s *Server) handleReady(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	ok := s.docker.Ping(ctx) == nil
	status := "ready"
	if !ok {
		status = "degraded"
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": status, "docker": ok})
}

func (s *Server) handleDashboard(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	conn := s.conn(r)

	running, stopped, paused, abnormal := 0, 0, 0, 0
	rows, cerr := s.docker.ListContainers(ctx)
	total := 0
	if cerr == nil {
		total = len(rows)
		for _, c := range rows {
			switch c.State {
			case "running":
				running++
			case "paused":
				paused++
			case "exited", "created":
				stopped++
			default:
				abnormal++
			}
		}
	}
	counts := map[string]any{
		"total": total, "running": running, "stopped": stopped,
		"paused": paused, "abnormal": abnormal,
	}

	if cerr != nil {
		for key := range counts {
			counts[key] = nil
		}
	}
	var images, volumes any
	if imgs, err := s.docker.ListImages(ctx); err == nil {
		images = len(imgs)
	}
	if vols, err := s.docker.ListVolumes(ctx); err == nil {
		volumes = len(vols)
	}
	var projects any
	if ps, err := s.scanProjects(ctx); err == nil {
		projects = len(ps)
	}

	agg := s.docker.AggregateStats(ctx)
	stats := statsMap(agg.Available, agg.CPUPercent, agg.MemBytes, agg.MemLimit,
		agg.NetRX, agg.NetTX, agg.IORead, agg.IOWrite, "运行容器合计（非宿主机整体使用率）")

	samples, _ := s.db.Samples(ctx)
	if samples == nil {
		samples = []store.Sample{}
	}
	recentOps, _ := s.db.Audits(ctx, 10)
	if recentOps == nil {
		recentOps = []map[string]any{}
	}
	runs, _ := s.db.Runs(ctx, 0, 50)
	if runs == nil {
		runs = []store.Run{}
	}
	recentRuns := runs
	if len(recentRuns) > 8 {
		recentRuns = recentRuns[:8]
	}
	failedRuns := []store.Run{}
	for _, run := range runs {
		if run.Status == "failure" || run.Status == "interrupted" {
			failedRuns = append(failedRuns, run)
			if len(failedRuns) >= 8 {
				break
			}
		}
	}
	events := s.docker.Events()
	if events == nil {
		events = []docker.EventRow{}
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"docker": conn, "containers": counts,
		"images": images, "volumes": volumes, "projects": projects,
		"stats": stats, "disk": s.disk(ctx), "samples": samples,
		"recent_ops": recentOps, "recent_runs": recentRuns, "failed_runs": failedRuns,
		"events": events, "generated_at": time.Now().Unix(),
	})
}
