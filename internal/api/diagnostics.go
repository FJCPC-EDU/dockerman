package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"runtime"
	"time"
)

// diagnostics 导出排障用的诊断包。刻意不包含:引擎地址里的凭据、
// 通知渠道 token、compose 内容、镜像层数据、容器日志。
func (s *Server) diagnostics(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	out := map[string]any{
		"manifest": map[string]any{
			"formatVersion": 1,
			"generatedAt":   time.Now().Format(time.RFC3339),
			"goVersion":     runtime.Version(),
			"os":            runtime.GOOS,
			"arch":          runtime.GOARCH,
			"warnings":      []string{},
		},
	}
	警告 := []string{}

	// Docker 引擎信息
	if info, err := s.engine().Info(ctx); err != nil {
		警告 = append(警告, "读取引擎信息失败: "+err.Error())
		out["docker"] = map[string]any{"error": err.Error()}
	} else {
		out["docker"] = info
	}
	if v, err := s.engine().Ping(ctx); err != nil {
		警告 = append(警告, "引擎连通性检测失败: "+err.Error())
	} else {
		out["apiVersion"] = v.APIVersion
	}

	// 资源规模(只报数量,不报名称/ID)
	containers, _ := s.engine().ListContainers(ctx, true)
	images, _ := s.engine().ListImages(ctx)
	volumes, _ := s.engine().ListVolumes(ctx)
	networks, _ := s.engine().ListNetworks(ctx)
	projects, _ := s.Projects.Scan()
	tasks := s.Store.Tasks()
	通知, _ := s.Store.NotificationSummary()
	渠道 := s.Store.Channels()
	运行数, 暂停数 := 0, 0
	for _, c := range containers {
		if c.State == "running" { 运行数++ }
		if c.State == "paused" { 暂停数++ }
	}
	out["counts"] = map[string]int{
		"containers": len(containers), "running": 运行数, "paused": 暂停数,
		"images": len(images), "volumes": len(volumes), "networks": len(networks),
		"projects": len(projects), "scheduledTasks": len(tasks),
		"notifications": 通知, "notificationChannels": len(渠道),
	}

	// 近期任务与通知(只含状态/时间/名称,不含目标凭据)
	最近任务 := []map[string]any{}
	for _, t := range tasks {
		最近任务 = append(最近任务, map[string]any{
			"name": t.Name, "taskType": t.TaskType, "enabled": t.Enabled,
			"schedule": t.Schedule, "lastStatus": t.LastStatus,
		})
	}
	out["recentTasks"] = 最近任务
	最近通知 := []map[string]any{}
	for _, n := range s.Store.Notifications(20) {
		最近通知 = append(最近通知, map[string]any{
			"type": n.Type, "category": n.Category, "read": n.Read,
			"createdAt": n.CreatedAt,
		})
	}
	out["recentNotifications"] = 最近通知
	out["manifest"].(map[string]any)["warnings"] = 警告

	data, err := json.MarshalIndent(out, "", "  ")
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	文件名 := fmt.Sprintf("dockerman-diagnostics-%s.json", time.Now().Format("20060102-150405"))
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Content-Disposition", `attachment; filename="`+文件名+`"`)
	_, _ = w.Write(data)
}