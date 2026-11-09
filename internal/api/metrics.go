package api

import (
	"context"
	"net/http"
	"runtime"
	"time"

	"dockerman/internal/store"
)

// StartMetricsSampler 每 2 分钟采一次运行中容器的 CPU/内存,落盘供性能历史使用。
func (s *Server) StartMetricsSampler(ctx context.Context) {
	go func() {
		s.sampleMetrics(ctx)
		ticker := time.NewTicker(2 * time.Minute)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.sampleMetrics(ctx)
			}
		}
	}()
}

func (s *Server) sampleMetrics(ctx context.Context) {
	containers, err := s.engine().ListContainers(ctx, false)
	if err != nil { return }
	var cpuSum float64
	var memUsed uint64
	for _, c := range containers {
		if c.State != "running" { continue }
		cpu, mem, _, err := s.engine().ContainerStats(ctx, c.ID)
		if err != nil { continue }
		cpuSum += cpu
		memUsed += mem
	}
	// CPU 上限按核心数换算成百分比;内存上限取引擎 MemTotal
	var memLimit uint64
	if info, err := s.engine().Info(ctx); err == nil && info.MemTotal > 0 {
		memLimit = uint64(info.MemTotal)
	} else {
		var m runtime.MemStats
		runtime.ReadMemStats(&m)
		memLimit = m.Sys
	}
	if cpuSum > 100*float64(runtime.NumCPU()) { cpuSum = 100 * float64(runtime.NumCPU()) }
	_ = s.Store.AddMetric(store.MetricPoint{
		At: time.Now(), CPUPct: cpuSum, MemBytes: memUsed, MemLimit: memLimit,
	})
}

// metricHistory 返回指定天数内的采样点(按时间正序)。
func (s *Server) metricHistory(w http.ResponseWriter, r *http.Request) {
	days := 1
	switch r.URL.Query().Get("days") {
	case "7": days = 7
	case "30": days = 30
	}
	from := time.Now().Add(-time.Duration(days) * 24 * time.Hour)
	points := s.Store.MetricsSince(from)
	if points == nil { points = []store.MetricPoint{} }
	// 30 天范围但只存了 7 天数据,按实际覆盖说明
	writeJSON(w, http.StatusOK, map[string]any{
		"days": days, "points": points, "count": len(points),
		"note": "面板进程可见的容器资源采样;缺失区间按无数据处理(不按空闲计算)",
	})
}