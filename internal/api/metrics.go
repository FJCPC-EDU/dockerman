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
// CPU/内存取自宿主机 /proc(容器内与宿主共享内核),磁盘取自挂载点真实容量;
// 都不再拿「运行中容器采样之和 / Docker df 估算」冒充系统全局值。
func (s *Server) systemStats(w http.ResponseWriter, r *http.Request) {
	info, infoErr := s.engine().Info(r.Context())

	cpuPct, cpuOK := hostCPUPercent()
	if !cpuOK {
		// 无 /proc(非 Linux 开发机):回退到面板采样,按核心数归一化
		if p, ok := s.Store.LatestMetric(); ok && infoErr == nil && info.NCPU > 0 {
			cpuPct = p.CPUPct / float64(info.NCPU)
			if cpuPct > 100 { cpuPct = 100 }
		}
	}
	memTotal, memAvail, memOK := hostMemory()
	var memUsed, memLimit uint64
	var memPct float64
	if memOK {
		memLimit, memUsed = memTotal, memTotal-memAvail
		memPct = float64(memUsed) / float64(memLimit) * 100
	} else if infoErr == nil && info.MemTotal > 0 {
		// 兜底:用引擎上报的物理内存总量,已用量退回定时采样值
		memLimit = uint64(info.MemTotal)
		if p, ok := s.Store.LatestMetric(); ok {
			memUsed = p.MemBytes
		}
		memPct = float64(memUsed) / float64(memLimit) * 100
	}

	// 磁盘:优先读项目根目录所在挂载点(容器内 bind mount 即宿主磁盘)的真实容量
	diskTotal, diskUsed, diskOK := hostDiskUsage(s.Projects.Root)
	var diskPct float64
	note := "CPU/内存来自宿主机 /proc;磁盘为挂载点真实容量"
	if !diskOK {
		// 非 Linux 开发机或 Statfs 失败:退回 Docker 存储占用估算,并如实标注
		if df, err := s.engine().SystemDF(r.Context()); err == nil {
			var u, l uint64
			for _, v := range []int64{df.ImagesSize, df.ContainersSize, df.VolumesSize, df.BuildCacheSize} {
				if v > 0 { u += uint64(v) }
			}
			if df.LayersSize > 0 { l = uint64(df.LayersSize) }
			diskUsed, diskTotal = u, l+u
			if diskTotal < diskUsed {
				diskTotal = diskUsed
			}
			note = "CPU/内存来自宿主机 /proc;磁盘为 Docker 存储占用估算(Statfs 不可用)"
		}
	}
	if diskTotal > 0 {
		diskPct = float64(diskUsed) / float64(diskTotal) * 100
	}
	if diskPct > 100 {
		diskPct = 100
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"cpuPct": cpuPct, "cpuRaw": cpuPct,
		"memUsed": memUsed, "memLimit": memLimit, "memPct": memPct,
		"diskUsed": diskUsed, "diskTotal": diskTotal, "diskPct": diskPct,
		"cpus": func() int { if infoErr == nil { return info.NCPU }; return 0 }(),
		"sampled": cpuOK && memOK,
		"note": note,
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