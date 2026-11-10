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

// systemStats 返回仪表盘用的实时资源概览。
func (s *Server) systemStats(w http.ResponseWriter, r *http.Request) {
	info, infoErr := s.engine().Info(r.Context())
	df, dfErr := s.engine().SystemDF(r.Context())

	cpuPct, memUsed, memLimit := 0.0, uint64(0), uint64(0)
	if p, ok := s.Store.LatestMetric(); ok {
		cpuPct, memUsed, memLimit = p.CPUPct, p.MemBytes, p.MemLimit
	}
	if memLimit == 0 && infoErr == nil && info.MemTotal > 0 {
		memLimit = uint64(info.MemTotal)
	}
	// CPU 是各容器百分比之和,按核心数上限归一化到 0~100
	cpuMax := 100.0
	if infoErr == nil && info.NCPU > 0 { cpuMax = float64(info.NCPU) * 100 }
	if cpuPct > cpuMax { cpuPct = cpuMax }
	cpuPctDisplay := 0.0
	if cpuMax > 0 { cpuPctDisplay = cpuPct / cpuMax * 100 }

	memPct := 0.0
	if memLimit > 0 { memPct = float64(memUsed) / float64(memLimit) * 100 }

	// 磁盘:用 Docker 占用(镜像+容器可写层+卷+构建缓存)作为"已用",LayersSize 作参考总量
	var diskUsed, diskTotal int64
	if dfErr == nil {
		diskUsed = df.ImagesSize + df.ContainersSize + df.VolumesSize + df.BuildCacheSize
		diskTotal = df.LayersSize + diskUsed
		if diskTotal < diskUsed { diskTotal = diskUsed }
	}
	diskPct := 0.0
	if diskTotal > 0 { diskPct = float64(diskUsed) / float64(diskTotal) * 100 }
	if diskTotal == 0 && infoErr == nil {
		// 引擎未提供时给个可解释的兜底:以实际占用为已用与总量,显示 100%
		diskTotal, diskUsed = df.ImagesSize+df.ContainersSize, df.ImagesSize+df.ContainersSize
		diskPct = 0
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"cpuPct": cpuPctDisplay, "cpuRaw": cpuPct,
		"memUsed": memUsed, "memLimit": memLimit, "memPct": memPct,
		"diskUsed": diskUsed, "diskTotal": diskTotal, "diskPct": diskPct,
		"cpus": func() int { if infoErr == nil { return info.NCPU }; return 0 }(),
		"sampled": memLimit > 0,
		"note": "CPU/内存来自面板定时采样;磁盘为 Docker 存储占用估算(非宿主机整盘)",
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