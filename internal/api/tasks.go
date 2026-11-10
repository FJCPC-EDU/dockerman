package api

import (
	"errors"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"dockerman/internal/cron"
	"dockerman/internal/store"
)

// cronPreview 用真实 cron 解析器算出表达式的下 5 次执行时间。
func (s *Server) cronPreview(w http.ResponseWriter, r *http.Request) {
	expr := strings.TrimSpace(r.URL.Query().Get("expr"))
	if expr == "" {
		writeJSON(w, http.StatusOK, map[string]any{"valid": false, "message": "请输入 cron 表达式"})
		return
	}
	sched, err := cron.Parse(expr)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"valid": false, "message": "表达式无效: " + err.Error()})
		return
	}
	基准 := time.Now()
	下次 := []string{}
	for i := 0; i < 5; i++ {
		t := sched.Next(基准)
		if t.IsZero() { break }
		下次 = append(下次, t.Format(time.RFC3339))
		基准 = t
	}
	if len(下次) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{"valid": true, "next": []string{}, "describe": cron.Describe(expr), "message": "该表达式在一年内没有可执行时间"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"valid": true, "next": 下次, "describe": cron.Describe(expr),
		"message": "接下来 5 次执行时间",
	})
}

// 任务列表项(带可读描述)
type taskView struct {
	store.ScheduledTask
	Describe      string     `json:"describe"`
	TaskTypeLabel string     `json:"taskTypeLabel"`
	NextRun       *time.Time `json:"nextRun"`
}

// listTasks 返回任务列表(带可读描述、任务类型中文、下次执行时间)。
func (s *Server) listTasks(w http.ResponseWriter, _ *http.Request) {
	tasks := s.Store.Tasks()
	out := make([]taskView, 0, len(tasks))
	for _, t := range tasks {
		规范任务类型(&t)
		v := taskView{
			ScheduledTask: t, Describe: cron.Describe(t.Schedule), NextRun: t.NextRun,
			TaskTypeLabel: 任务类型中文[t.TaskType],
		}
		if t.Enabled {
			if sched, err := cron.Parse(t.Schedule); err == nil {
				next := sched.Next(time.Now())
				if !next.IsZero() {
					v.NextRun = &next
				}
			}
		} else {
			v.NextRun = nil
		}
		out = append(out, v)
	}
	writeJSON(w, http.StatusOK, out)
}

// taskHistory 返回某任务的执行历史。
func (s *Server) taskHistory(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "无效的任务 ID")
		return
	}
	writeJSON(w, http.StatusOK, s.Store.TaskRuns(id))
}

// batchTasks 批量启用/停用/执行/删除。
func (s *Server) batchTasks(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs    []int64 `json:"ids"`
		Action string  `json:"action"` // enable|disable|run|delete
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if len(req.IDs) == 0 {
		writeError(w, http.StatusBadRequest, "没有选中任务")
		return
	}
	结果 := map[string]int{"ok": 0, "fail": 0}
	for _, id := range req.IDs {
		var 失败 bool
		switch req.Action {
		case "enable", "disable":
			t, ok := s.Store.TaskByID(id)
			if !ok {
				失败 = true
				break
			}
			t.Enabled = req.Action == "enable"
			if _, err := s.Store.UpdateTask(t); err != nil {
				失败 = true
			}
		case "run":
			t, ok := s.Store.TaskByID(id)
			if !ok {
				失败 = true
				break
			}
			状态, 文本 := s.executeTask(r.Context(), t)
			_ = s.Store.RecordTaskRun(id, time.Now(), 状态, 文本, t.NextRun, true)
			失败 = 状态 != "成功"
		case "delete":
			if err := s.Store.DeleteTask(id); err != nil {
				失败 = true
			}
		default:
			writeError(w, http.StatusBadRequest, "不支持的批量操作: "+req.Action)
			return
		}
		if 失败 {
			结果["fail"]++
		} else {
			结果["ok"]++
		}
	}
	s.recalcNext()
	writeJSON(w, http.StatusOK, map[string]any{"message": "批量操作完成", "result": 结果})
}

func (s *Server) createTask(w http.ResponseWriter, r *http.Request) {
	var req store.ScheduledTask
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if msg := 校验任务(req); msg != "" {
		writeError(w, http.StatusBadRequest, msg)
		return
	}
	规范任务类型(&req)
	req.Enabled = true
	t, err := s.Store.CreateTask(req)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.recalcNext()
	writeJSON(w, http.StatusCreated, t)
}

func (s *Server) updateTask(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "无效的任务 ID")
		return
	}
	var req store.ScheduledTask
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	req.ID = id
	if msg := 校验任务(req); msg != "" {
		writeError(w, http.StatusBadRequest, msg)
		return
	}
	规范任务类型(&req)
	t, err := s.Store.UpdateTask(req)
	if errors.Is(err, os.ErrNotExist) {
		writeError(w, http.StatusNotFound, "任务不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.recalcNext()
	writeJSON(w, http.StatusOK, t)
}

func (s *Server) deleteTask(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "无效的任务 ID")
		return
	}
	if err := s.Store.DeleteTask(id); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			writeError(w, http.StatusNotFound, "任务不存在")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "任务已删除"})
}

// runTaskNow 立即执行一次,不影响既定的下次执行时间。
func (s *Server) runTaskNow(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "无效的任务 ID")
		return
	}
	t, ok := s.Store.TaskByID(id)
	if !ok {
		writeError(w, http.StatusNotFound, "任务不存在")
		return
	}
	状态, 错误文本 := s.executeTask(r.Context(), t)
	_ = s.Store.RecordTaskRun(t.ID, time.Now(), 状态, 错误文本, t.NextRun, true)
	if 状态 != "成功" {
		writeError(w, http.StatusBadGateway, 错误文本)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "执行成功"})
}

// toggleTask 启用/停用。
func (s *Server) toggleTask(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "无效的任务 ID")
		return
	}
	t, ok := s.Store.TaskByID(id)
	if !ok {
		writeError(w, http.StatusNotFound, "任务不存在")
		return
	}
	var req struct {
		Enabled bool `json:"enabled"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	t.Enabled = req.Enabled
	if _, err := s.Store.UpdateTask(t); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.recalcNext()
	writeJSON(w, http.StatusOK, map[string]any{"message": "已更新", "enabled": t.Enabled})
}

func 校验任务(t store.ScheduledTask) string {
	if strings.TrimSpace(t.Name) == "" {
		return "任务名称不能为空"
	}
	类型 := t.TaskType
	if 类型 == "" {
		规范任务类型(&t)
		类型 = t.TaskType
	}
	if !合法任务类型(类型) {
		return "任务类型不合法: " + 类型
	}
	// 只有容器动作需要目标
	if (类型 == TaskContainerStart || 类型 == TaskContainerStop || 类型 == TaskContainerRestart) &&
		strings.TrimSpace(t.Target) == "" {
		return "容器任务必须指定目标容器"
	}
	if _, err := cron.Parse(t.Schedule); err != nil {
		return "cron 表达式无效: " + err.Error()
	}
	return ""
}