package api

import (
	"bufio"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// 宿主机真实资源(容器内 /proc 与宿主共享内核,/proc/stat /proc/meminfo 即宿主机全局值)。
// 之前用「运行中容器采样之和」当系统 CPU/内存是错的,这里改为读取 /proc。

type cpuSample struct {
	total uint64
	idle  uint64
	at    time.Time
}

var cpuMu sync.Mutex
var lastCPUSample cpuSample

func readProcStat() (total, idle uint64, ok bool) {
	b, err := os.ReadFile("/proc/stat")
	if err != nil {
		return 0, 0, false
	}
	for _, line := range strings.Split(string(b), "\n") {
		if !strings.HasPrefix(line, "cpu ") {
			continue
		}
		fields := strings.Fields(line)
		var vals []uint64
		for _, x := range fields[1:] {
			v, _ := strconv.ParseUint(x, 10, 64)
			vals = append(vals, v)
		}
		if len(vals) < 4 {
			return 0, 0, false
		}
		var t uint64
		for _, v := range vals {
			t += v
		}
		return t, vals[3], true // user,nice,system,idle...
	}
	return 0, 0, false
}

// hostCPUPercent 用与上次采样的差值算宿主机 CPU 使用率(0-100)。
// 首次或无有效间隔时做一次 200ms 双采样,保证首屏就有真实值。
func hostCPUPercent() (float64, bool) {
	t, i, ok := readProcStat()
	if !ok {
		return 0, false
	}
	cpuMu.Lock()
	prev := lastCPUSample
	lastCPUSample = cpuSample{t, i, time.Now()}
	cpuMu.Unlock()
	if prev.at.IsZero() || t <= prev.total || time.Since(prev.at) > 30*time.Second {
		time.Sleep(200 * time.Millisecond)
		t2, i2, ok2 := readProcStat()
		if !ok2 {
			return 0, false
		}
		prev = cpuSample{t, i, time.Now()}
		cpuMu.Lock()
		lastCPUSample = cpuSample{t2, i2, time.Now()}
		cpuMu.Unlock()
		t, i = t2, i2
	}
	dt := t - prev.total
	di := i - prev.idle
	if dt == 0 {
		return 0, true
	}
	pct := float64(dt-di) / float64(dt) * 100
	if pct < 0 {
		pct = 0
	}
	if pct > 100 {
		pct = 100
	}
	return pct, true
}

// hostMemory 读取宿主机内存总量与可用量(字节)。
func hostMemory() (total, available uint64, ok bool) {
	f, err := os.Open("/proc/meminfo")
	if err != nil {
		return 0, 0, false
	}
	defer f.Close()
	s := bufio.NewScanner(f)
	for s.Scan() {
		line := s.Text()
		fields := strings.Fields(line)
		if len(fields) < 2 {
			continue
		}
		v, _ := strconv.ParseUint(fields[1], 10, 64)
		switch {
		case strings.HasPrefix(line, "MemTotal:"):
			total = v * 1024
		case strings.HasPrefix(line, "MemAvailable:"):
			available = v * 1024
		}
	}
	return total, available, total > 0
}