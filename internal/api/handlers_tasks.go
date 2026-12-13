package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"dockerman/internal/store"
	"dockerman/internal/tasks"
)

const tzDefault = "Asia/Shanghai"

var taskKinds = []map[string]any{
	{"value": "container_start", "label": "启动容器", "target_label": "容器 ID 或名称", "needs_target": true},
	{"value": "container_stop", "label": "停止容器", "target_label": "容器 ID 或名称", "needs_target": true},
	{"value": "container_restart", "label": "重启容器", "target_label": "容器 ID 或名称", "needs_target": true},
	{"value": "image_pull", "label": "拉取镜像", "target_label": "镜像引用（如 nginx:latest）", "needs_target": true},
	{"value": "compose_update", "label": "更新 Compose 项目（pull + up -d）", "target_label": "项目目录名", "needs_target": true},
	{"value": "cleanup", "label": "空间清理", "target_label": "（无需填写）", "needs_target": false},
}

var cronPresets = []map[string]any{
	{"value": "0 3 * * *", "label": "每天凌晨 3 点"},
	{"value": "0 4 * * 0", "label": "每周日 4 点"},
	{"value": "*/30 * * * *", "label": "每 30 分钟"},
	{"value": "0 2 1 * *", "label": "每月 1 日 2 点"},
}

func cleanupCategoryOpts() []map[string]any {
	out := []map[string]any{}
	for _, cat := range []struct {
		value, label string
		def          bool
	}{
		{"containers", "已停止的容器", true},
		{"dangling_images", "悬空镜像", true},
		{"unused_images", "未使用的镜像", true},
		{"build_cache", "构建缓存", true},
		{"networks", "未使用的网络", true},
		{"volumes", "未使用的卷（含数据，默认不勾选）", false},
	} {
		out = append(out, map[string]any{"value": cat.value, "label": cat.label, "default": cat.def})
	}
	return out
}

func validKind(k string) bool {
	for _, m := range taskKinds {
		if m["value"] == k {
			return true
		}
	}
	return false
}

// taskView converts the stored Options string back into the object the UI sent.
func taskView(t store.Task) map[string]any {
	opts := map[string]any{}
	if t.Options != "" {
		_ = json.Unmarshal([]byte(t.Options), &opts)
		if opts == nil {
			opts = map[string]any{}
		}
	}
	var next any
	if n, ok := tasks.Next(t.Cron, t.TZ, time.Now()); ok {
		next = n.Unix()
	}
	return map[string]any{
		"id": t.ID, "name": t.Name, "kind": t.Kind, "target": t.Target,
		"cron": t.Cron, "tz": t.TZ, "enabled": t.Enabled, "options": opts,
		"created_at": t.CreatedAt, "next_run": next, "describe": tasks.Describe(t.Cron),
	}
}

type taskBody struct {
	Name    string         `json:"name"`
	Kind    string         `json:"kind"`
	Target  string         `json:"target"`
	Cron    string         `json:"cron"`
	TZ      string         `json:"tz"`
	Enabled bool           `json:"enabled"`
	Options map[string]any `json:"options"`
}

func (b taskBody) toTask() (store.Task, error) {
	name := trim(b.Name)
	if len(name) > 200 {
		return store.Task{}, fmt.Errorf("任务名称过长（UTF-8 编码长度上限为 200）")
	}
	if name == "" {
		return store.Task{}, fmt.Errorf("任务名称不能为空")
	}
	if !validKind(b.Kind) {
		return store.Task{}, fmt.Errorf("未知任务类型：%s", b.Kind)
	}
	if b.Kind != "cleanup" && trim(b.Target) == "" {
		return store.Task{}, fmt.Errorf("请选择容器、项目或镜像目标")
	}
	if b.Kind == "cleanup" {
		categories, ok := b.Options["categories"].([]any)
		if !ok || len(categories) == 0 {
			return store.Task{}, fmt.Errorf("请选择至少一个清理类别")
		}
		allowed := map[string]bool{}
		for _, category := range cleanupCategoryOpts() {
			allowed[category["value"].(string)] = true
		}
		seen := map[string]bool{}
		for _, category := range categories {
			value, ok := category.(string)
			if !ok || !allowed[value] || seen[value] {
				return store.Task{}, fmt.Errorf("清理类别无效或重复")
			}
			seen[value] = true
		}
	}
	cron := trim(b.Cron)
	if _, err := tasks.Parse(cron); err != nil {
		return store.Task{}, fmt.Errorf("Cron 表达式无效：%w", err)
	}
	tz := trim(b.TZ)
	if tz == "" {
		tz = tzDefault
	}
	if _, err := time.LoadLocation(tz); err != nil {
		return store.Task{}, fmt.Errorf("时区无效：%s", tz)
	}
	if _, ok := tasks.Next(cron, tz, time.Now()); !ok {
		return store.Task{}, fmt.Errorf("未来四年内没有匹配的执行时间")
	}
	opts := "{}"
	if b.Options != nil {
		raw, err := json.Marshal(b.Options)
		if err != nil {
			return store.Task{}, fmt.Errorf("options 无法序列化：%w", err)
		}
		opts = string(raw)
	}
	return store.Task{
		Name: name, Kind: b.Kind, Target: trim(b.Target), Cron: cron,
		TZ: tz, Enabled: b.Enabled, Options: opts,
	}, nil
}

func trim(s string) string { return strings.TrimSpace(s) }

func (s *Server) handleTasksList(w http.ResponseWriter, r *http.Request) {
	list, err := s.db.Tasks(r.Context())
	if err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	views := []map[string]any{}
	for _, t := range list {
		views = append(views, taskView(t))
	}
	writeJSON(w, http.StatusOK, map[string]any{"tasks": views, "tz_default": tzDefault})
}

func (s *Server) handleTasksOptions(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"kinds": taskKinds, "cron_presets": cronPresets,
		"cleanup_categories": cleanupCategoryOpts(), "tz_default": tzDefault,
	})
}

func (s *Server) handleCronDescribe(w http.ResponseWriter, r *http.Request) {
	expr := r.URL.Query().Get("expr")
	tz := r.URL.Query().Get("tz")
	if tz == "" {
		tz = tzDefault
	}
	if _, err := tasks.Parse(expr); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"valid": false, "describe": "无效表达式", "next": nil, "error": err.Error()})
		return
	}
	if _, err := time.LoadLocation(tz); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"valid": false, "describe": "时区无效", "next": nil, "error": err.Error()})
		return
	}
	var next any
	if n, ok := tasks.Next(expr, tz, time.Now()); ok {
		next = n.Unix()
	}
	message := ""
	if next == nil {
		message = "未来四年内没有匹配的执行时间"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"valid": next != nil, "describe": tasks.Describe(expr), "next": next, "error": message,
	})
}

func (s *Server) handleTasksCreate(w http.ResponseWriter, r *http.Request) {
	var b taskBody
	if err := decode(r, &b); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	t, err := b.toTask()
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.db.SaveTask(r.Context(), &t); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	s.tasks.Reload()
	s.db.Audit(r.Context(), s.auth.User(r), "task.create", t.Name, "success")
	writeJSON(w, http.StatusOK, map[string]any{"task": taskView(t)})
}

func (s *Server) handleTaskUpdate(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		fail(w, http.StatusBadRequest, "任务 ID 无效")
		return
	}
	existing, err := s.db.Task(r.Context(), id)
	if err != nil {
		fail(w, http.StatusNotFound, "任务不存在")
		return
	}
	var b taskBody
	if err := decode(r, &b); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	t, err := b.toTask()
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	t.ID = existing.ID
	t.CreatedAt = existing.CreatedAt
	if err := s.db.SaveTask(r.Context(), &t); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	s.tasks.Reload()
	s.db.Audit(r.Context(), s.auth.User(r), "task.update", t.Name, "success")
	writeJSON(w, http.StatusOK, map[string]any{"task": taskView(t)})
}

func (s *Server) handleTaskToggle(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		fail(w, http.StatusBadRequest, "任务 ID 无效")
		return
	}
	t, err := s.db.Task(r.Context(), id)
	if err != nil {
		fail(w, http.StatusNotFound, "任务不存在")
		return
	}
	t.Enabled = !t.Enabled
	if err := s.db.SaveTask(r.Context(), &t); err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.tasks.Reload()
	writeJSON(w, http.StatusOK, map[string]any{"enabled": t.Enabled})
}

func (s *Server) handleTaskRun(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		fail(w, http.StatusBadRequest, "任务 ID 无效")
		return
	}
	t, err := s.db.Task(r.Context(), id)
	if err != nil {
		fail(w, http.StatusNotFound, "任务不存在")
		return
	}
	runID, err := s.tasks.RunTask(r.Context(), t, "manual")
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"run_id": runID})
}

func (s *Server) handleTaskDelete(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		fail(w, http.StatusBadRequest, "任务 ID 无效")
		return
	}
	if err := s.db.DeleteTask(r.Context(), id); err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.tasks.Reload()
	s.db.Audit(r.Context(), s.auth.User(r), "task.delete", r.PathValue("id"), "success")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) handleRunsList(w http.ResponseWriter, r *http.Request) {
	taskID, _ := strconv.ParseInt(r.URL.Query().Get("task_id"), 10, 64)
	limit := intParam(r, "limit", 50)
	if limit < 1 || limit > 200 {
		limit = 50
	}
	runs, err := s.db.Runs(r.Context(), taskID, limit)
	if err != nil {
		fail(w, http.StatusInternalServerError, err.Error())
		return
	}
	if runs == nil {
		runs = []store.Run{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"runs": runs})
}

func (s *Server) handleRunGet(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		fail(w, http.StatusBadRequest, "执行记录 ID 无效")
		return
	}
	run, err := s.db.Run(r.Context(), id)
	if err != nil {
		fail(w, http.StatusNotFound, "执行记录不存在")
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func (s *Server) handleRunCancel(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil || id <= 0 {
		fail(w, http.StatusBadRequest, "执行记录 ID 无效")
		return
	}
	if err := s.ops.Cancel(id); err != nil {
		if err := s.tasks.Cancel(id); err != nil {
			fail(w, http.StatusConflict, err.Error())
			return
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}
