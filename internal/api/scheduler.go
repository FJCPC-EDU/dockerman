package api

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"dockerman/internal/cron"
	"dockerman/internal/store"
)

// 任务类型,对齐原项目社区版。
const (
	TaskContainerStart    = "container_start"
	TaskContainerStop     = "container_stop"
	TaskContainerRestart  = "container_restart"
	TaskImageUpdateCheck  = "image_update_check"
	TaskBuildCachePrune   = "build_cache_prune"
)

var 任务类型中文 = map[string]string{
	TaskContainerStart:   "容器启动",
	TaskContainerStop:    "容器停止",
	TaskContainerRestart: "容器重启",
	TaskImageUpdateCheck: "镜像更新检测",
	TaskBuildCachePrune:  "清理构建缓存",
}

func 合法任务类型(t string) bool { _, ok := 任务类型中文[t]; return ok }

// 老数据的 Kind/Action 映射到 TaskType
func 规范任务类型(t *store.ScheduledTask) {
	if t.TaskType != "" {
		return
	}
	switch t.Kind {
	case "compose":
		switch t.Action {
		case "start":
			t.TaskType = TaskContainerStart
		case "stop":
			t.TaskType = TaskContainerStop
		default:
			t.TaskType = TaskContainerRestart
		}
	default:
		switch t.Action {
		case "start":
			t.TaskType = TaskContainerStart
		case "stop":
			t.TaskType = TaskContainerStop
		default:
			t.TaskType = TaskContainerRestart
		}
	}
}

// StartScheduler 启动定时任务循环。每 20 秒检查一次到期的任务。
func (s *Server) StartScheduler(ctx context.Context) {
	go func() {
		s.recalcNext()
		ticker := time.NewTicker(20 * time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.runDueTasks(ctx)
			}
		}
	}()
}

// 防重入:同一任务不并发执行
var 运行中 = struct {
	sync.Mutex
	m map[int64]bool
}{m: map[int64]bool{}}

func 占用任务(id int64) bool {
	运行中.Lock()
	defer 运行中.Unlock()
	if 运行中.m[id] {
		return false
	}
	运行中.m[id] = true
	return true
}
func 释放任务(id int64) {
	运行中.Lock()
	delete(运行中.m, id)
	运行中.Unlock()
}

func (s *Server) recalcNext() {
	now := time.Now()
	for _, t := range s.Store.Tasks() {
		if !t.Enabled {
			continue
		}
		sched, err := cron.Parse(t.Schedule)
		if err != nil {
			continue
		}
		next := sched.Next(now)
		if t.NextRun == nil || !t.NextRun.Equal(next) {
			_ = s.Store.SetTaskNext(t.ID, &next)
		}
	}
}

func (s *Server) runDueTasks(ctx context.Context) {
	now := time.Now().Truncate(time.Minute)
	for _, t := range s.Store.Tasks() {
		规范任务类型(&t)
		if !t.Enabled {
			continue
		}
		sched, err := cron.Parse(t.Schedule)
		if err != nil {
			continue
		}
		if t.NextRun == nil {
			next := sched.Next(now)
			_ = s.Store.SetTaskNext(t.ID, &next)
			continue
		}
		if t.NextRun.After(now) || !占用任务(t.ID) {
			continue
		}
		状态, 错误文本 := s.executeTask(ctx, t)
		释放任务(t.ID)
		next := sched.Next(now)
		_ = s.Store.RecordTaskRun(t.ID, now, 状态, 错误文本, &next, false)
		if 状态 != "成功" {
			s.emitNotification("error", "task_failed", "定时任务执行失败", "任务「"+t.Name+"」执行失败: "+错误文本)
		}
	}
}

// executeTask 按 TaskType 分发执行。
func (s *Server) executeTask(ctx context.Context, t store.ScheduledTask) (string, string) {
	c, cancel := context.WithTimeout(ctx, 15*time.Minute)
	defer cancel()
	规范任务类型(&t)

	switch t.TaskType {
	case TaskContainerStart, TaskContainerStop, TaskContainerRestart:
		return s.runContainerTask(c, t)
	case TaskImageUpdateCheck:
		return s.runImageCheckTask(c, t)
	case TaskBuildCachePrune:
		return s.runBuildCacheTask(c, t)
	}
	return "失败", "未知的任务类型: " + t.TaskType
}

func (s *Server) runContainerTask(c context.Context, t store.ScheduledTask) (string, string) {
	动作 := map[string]string{
		TaskContainerStart: "start", TaskContainerStop: "stop", TaskContainerRestart: "restart",
	}[t.TaskType]
	目标列表 := 拆目标(t.Target)
	if len(目标列表) == 0 {
		return "失败", "未指定目标容器"
	}
	containers, err := s.engine().ListContainers(c, true)
	if err != nil {
		return "失败", "读取容器列表失败: " + err.Error()
	}
	// 面板自身容器禁止通过定时任务操作
	本机, _ := os.Hostname()
	var 失败 []string
	成功数 := 0
	for _, 目标 := range 目标列表 {
		var id string
		for _, ct := range containers {
			if ct.Name() == 目标 || strings.HasPrefix(ct.ID, 目标) {
				id = ct.ID
				break
			}
		}
		if id == "" {
			失败 = append(失败, 目标+": 找不到容器")
			continue
		}
		if strings.HasPrefix(id, 本机) {
			失败 = append(失败, 目标+": 不能操作面板自身容器")
			continue
		}
		if err := s.engine().ContainerAction(c, id, 动作); err != nil {
			失败 = append(失败, 目标+": "+err.Error())
			continue
		}
		成功数++
	}
	if len(失败) > 0 {
		return "失败", fmt.Sprintf("成功 %d 个,失败: %s", 成功数, strings.Join(失败, "; "))
	}
	return "成功", fmt.Sprintf("已对 %d 个容器执行 %s", 成功数, 动作)
}

func (s *Server) runImageCheckTask(c context.Context, _ store.ScheduledTask) (string, string) {
	结果 := s.runImageUpdateCheck(c)
	if s.Store != nil {
		_ = s.Store.SaveImageUpdates(结果.Updates, time.Now())
	}
	可更新 := 0
	for _, v := range 结果.Updates {
		if v {
			可更新++
		}
	}
	return "成功", fmt.Sprintf("核验 %d 个镜像,发现 %d 个可更新,%d 个无法核验,耗时 %s",
		结果.Checked, 可更新, len(结果.Failures), 结果.Elapsed)
}

func (s *Server) runBuildCacheTask(c context.Context, t store.ScheduledTask) (string, string) {
	全部 := false
	var 保留 int64
	if t.Payload != "" {
		var p struct {
			All         bool  `json:"all"`
			KeepStorage int64 `json:"keep_storage"`
		}
		if err := json.Unmarshal([]byte(t.Payload), &p); err != nil {
			return "失败", "解析任务参数失败: " + err.Error()
		}
		全部, 保留 = p.All, p.KeepStorage
	}
	if _, err := s.engine().Prune(c, "build"); err != nil {
		return "失败", "清理构建缓存失败: " + err.Error()
	}
	return "成功", fmt.Sprintf("构建缓存已清理(all=%v, 保留=%dB)", 全部, 保留)
}

func 拆目标(s string) []string {
	out := []string{}
	for _, p := range strings.Split(s, ",") {
		if v := strings.TrimSpace(p); v != "" {
			out = append(out, v)
		}
	}
	return out
}

// 保留旧的函数引用,避免 compose 任务历史数据丢失时可降级
var _ = exec.LookPath
var _ = filepath.Dir