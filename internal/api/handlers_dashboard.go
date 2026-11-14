package api

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"

	"dockerman/internal/common"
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

func (s *Server) startDashboard() {
	s.dashboardMu.Lock()
	defer s.dashboardMu.Unlock()
	if s.dashboardStarted || s.dashboardStopped {
		return
	}
	s.dashboardStarted = true
	s.dashboardWG.Add(1)
	go s.dashboardLoop()
}

// One sampler feeds both the dashboard and history; browser visits never resample Docker.
func (s *Server) dashboardLoop() {
	defer s.dashboardWG.Done()
	ticker := time.NewTicker(20 * time.Second)
	defer ticker.Stop()
	first := true
	var sampleAt time.Time
	for {
		s.dashboardMu.Lock()
		s.dashboardRefreshing = true
		s.dashboardMu.Unlock()
		ctx, cancel := context.WithTimeout(s.dashboardCtx, 20*time.Second)
		fresh := s.collectDashboard(ctx)
		conn := fresh["docker"].(docker.Conn)
		stats := fresh["stats"].(map[string]any)
		if conn.Connected && stats["available"] == true && time.Since(sampleAt) >= time.Minute {
			cpu, cpuOK := stats["cpu_percent"].(*float64)
			mem, memOK := stats["mem_bytes"].(*uint64)
			counts := fresh["containers"].(map[string]any)
			running, runningOK := counts["running"].(int)
			if cpuOK && cpu != nil && memOK && mem != nil && runningOK {
				s.db.AddSample(ctx, store.Sample{At: time.Now().Unix(), Running: running, CPU: *cpu, Mem: float64(*mem),
					NetRX: float64(stats["net_rx"].(uint64)), NetTX: float64(stats["net_tx"].(uint64)),
					IOR: float64(stats["io_read"].(uint64)), IOW: float64(stats["io_write"].(uint64))})
				sampleAt = time.Now()
			}
		}
		cancel()
		s.dashboardMu.Lock()
		if conn.Connected || s.dashboardCache == nil {
			s.dashboardCache, s.dashboardAt = fresh, time.Now()
		} else {
			// Preserve the last known values while explicitly reporting a disconnected daemon.
			copy := copyDashboard(s.dashboardCache)
			copy["docker"] = conn
			s.dashboardCache = copy
		}
		s.dashboardError, _ = fresh["refresh_error"].(string)
		s.dashboardRefreshing = false
		s.dashboardMu.Unlock()
		if first {
			close(s.dashboardReady)
			first = false
		}
		select {
		case <-s.dashboardCtx.Done():
			return
		case <-ticker.C:
		case <-s.dashboardWake:
		}
	}
}

func copyDashboard(src map[string]any) map[string]any {
	out := make(map[string]any, len(src)+3)
	for key, value := range src {
		out[key] = value
	}
	return out
}

func (s *Server) handleDashboard(w http.ResponseWriter, r *http.Request) {
	s.startDashboard()
	select {
	case <-s.dashboardReady:
	case <-r.Context().Done():
		return
	case <-s.dashboardCtx.Done():
		fail(w, http.StatusServiceUnavailable, "服务正在退出")
		return
	}
	s.dashboardMu.Lock()
	out := copyDashboard(s.dashboardCache)
	age := time.Since(s.dashboardAt).Seconds()
	out["cached"], out["cache_age_seconds"] = true, age
	out["refreshing"], out["refresh_error"] = s.dashboardRefreshing, s.dashboardError
	s.dashboardMu.Unlock()
	if age >= 20 {
		select {
		case s.dashboardWake <- struct{}{}:
		default:
		}
		out["refreshing"] = true
	}
	writeJSON(w, http.StatusOK, out)
}

func hostStatsMap(agg docker.StatsView, conn docker.Conn) map[string]any {
	stats := statsMap(agg.Available, agg.CPUPercent, agg.MemBytes, agg.MemLimit,
		agg.NetRX, agg.NetTX, agg.IORead, agg.IOWrite, "运行容器合计占宿主机容量；不是宿主机所有进程的整体使用率。网络与 IO 为累计量。")
	for _, key := range []string{"host_cpu_percent", "host_mem_percent", "cpu_cores_used", "host_cpus", "host_mem_bytes"} {
		stats[key] = nil
	}
	if conn.HostCPUs > 0 {
		stats["host_cpus"] = conn.HostCPUs
		if agg.Available && agg.CPUPercent != nil {
			stats["host_cpu_percent"] = *agg.CPUPercent / float64(conn.HostCPUs)
			stats["cpu_cores_used"] = *agg.CPUPercent / 100
		}
	}
	if conn.HostMemory > 0 {
		stats["host_mem_bytes"] = conn.HostMemory
		if agg.Available && agg.MemBytes != nil {
			stats["host_mem_percent"] = float64(*agg.MemBytes) / float64(conn.HostMemory) * 100
		}
	}
	return stats
}

func (s *Server) collectDashboard(ctx context.Context) map[string]any {
	var conn docker.Conn
	var rows []docker.ContainerRow
	var cerr error
	var images, volumes, projects any
	var agg docker.StatsView
	var disk map[string]any
	var wg sync.WaitGroup
	var errMu sync.Mutex
	errors := []string{}
	probe := func(label string, fn func() error) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := fn(); err != nil {
				errMu.Lock()
				errors = append(errors, label+"："+common.Redact(err.Error()))
				errMu.Unlock()
			}
		}()
	}
	probe("连接", func() error { conn = s.docker.ConnInfo(ctx); return nil })
	probe("容器", func() error { rows, cerr = s.docker.ListContainers(ctx); return cerr })
	probe("镜像", func() error {
		list, err := s.docker.ListImages(ctx)
		if err == nil {
			images = len(list)
		}
		return err
	})
	probe("卷", func() error {
		list, err := s.docker.ListVolumes(ctx)
		if err == nil {
			volumes = len(list)
		}
		return err
	})
	probe("项目", func() error {
		list, err := s.compose.Scan(ctx, nil)
		if err == nil {
			projects = len(list)
		}
		return err
	})
	probe("资源", func() error { agg = s.docker.AggregateStats(ctx); return nil })
	probe("磁盘", func() error { disk = s.disk(ctx); return nil })
	wg.Wait()
	counts := map[string]any{"total": nil, "running": nil, "stopped": nil, "paused": nil, "abnormal": nil}
	if cerr == nil {
		running, stopped, paused, abnormal := 0, 0, 0, 0
		for _, ctr := range rows {
			switch ctr.State {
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
		counts = map[string]any{"total": len(rows), "running": running, "stopped": stopped, "paused": paused, "abnormal": abnormal}
	}
	if conn.Error != "" {
		errors = append(errors, conn.Error)
	}
	if !agg.Available {
		errors = append(errors, "部分运行容器资源采样失败")
	}
	if disk["available"] != true {
		errors = append(errors, "Docker 磁盘用量暂不可用")
	}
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
	// Dashboard rows link to /runs/{id}; cached snapshots do not need execution log payloads.
	for i := range runs {
		runs[i].Log = ""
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
	return map[string]any{
		"docker": conn, "containers": counts, "images": images, "volumes": volumes, "projects": projects,
		"stats": hostStatsMap(agg, conn), "disk": disk, "samples": samples,
		"recent_ops": recentOps, "recent_runs": recentRuns, "failed_runs": failedRuns, "events": events,
		"generated_at": time.Now().Unix(), "refresh_error": strings.Join(errors, "；"),
	}
}
