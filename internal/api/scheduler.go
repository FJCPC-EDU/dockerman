package api

import (
	"context"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"dockerman/internal/cron"
	"dockerman/internal/store"
)

// StartScheduler 启动定时任务循环。每 30 秒检查一次到期的任务。
func (s *Server) StartScheduler(ctx context.Context) {
	go func() {
		// 启动时先补算一次下次执行时间
		s.recalcNext()
		ticker := time.NewTicker(30 * time.Second)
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

// recalcNext 为所有启用任务重算 nextRun。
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
		if !t.Enabled {
			continue
		}
		sched, err := cron.Parse(t.Schedule)
		if err != nil {
			continue
		}
		// 首次见到该任务时先记下次时间,不立即执行
		if t.NextRun == nil {
			next := sched.Next(now)
			_ = s.Store.SetTaskNext(t.ID, &next)
			continue
		}
		if t.NextRun.After(now) {
			continue
		}
		状态, 错误文本 := s.executeTask(ctx, t)
		next := sched.Next(now)
		_ = s.Store.RecordTaskRun(t.ID, now, 状态, 错误文本, &next)
		log.Printf("定时任务 #%d %s 执行完毕: %s %s", t.ID, t.Name, 状态, 错误文本)
	}
}

// executeTask 执行一条任务,返回 成功/失败 与错误信息。
func (s *Server) executeTask(ctx context.Context, t store.ScheduledTask) (string, string) {
	c, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()

	switch t.Kind {
	case "container":
		containers, err := s.engine().ListContainers(c, true)
		if err != nil {
			return "失败", "读取容器列表失败: " + err.Error()
		}
		// 面板自己是容器时,不允许通过定时任务操作它,否则任务会把执行者一起重启掉
		本机, _ := os.Hostname()
		var id string
		for _, ct := range containers {
			if ct.Name() == t.Target || strings.HasPrefix(ct.ID, t.Target) {
				id = ct.ID
				break
			}
		}
		if id == "" {
			return "失败", "找不到容器: " + t.Target
		}
		if strings.HasPrefix(id, 本机) {
			return "失败", "不能通过定时任务操作面板自身容器"
		}
		if err := s.engine().ContainerAction(c, id, t.Action); err != nil {
			return "失败", err.Error()
		}
		return "成功", ""

	case "compose":
		p, err := s.Projects.Get(t.Target)
		if err != nil {
			return "失败", "项目不存在: " + t.Target
		}
		if _, err := exec.LookPath("docker"); err != nil {
			return "失败", "未找到 docker 命令"
		}
		args := append([]string{"compose", "-p", p.Name, "-f", p.ComposeFile}, actionToComposeArgs(t.Action)...)
		cmd := exec.CommandContext(c, "docker", args...)
		cmd.Dir = filepath.Dir(p.ComposeFile)
		out, err := cmd.CombinedOutput()
		if err != nil {
			return "失败", fmt.Sprintf("%v: %s", err, strings.TrimSpace(string(out)))
		}
		return "成功", ""
	}
	return "失败", "未知的任务类型: " + t.Kind
}
