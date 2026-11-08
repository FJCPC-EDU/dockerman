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

// 任务列表项(带可读描述)
type taskView struct {
	store.ScheduledTask
	Describe string     `json:"describe"`
	NextRun  *time.Time `json:"nextRun"`
}

func (s *Server) listTasks(w http.ResponseWriter, _ *http.Request) {
	tasks := s.Store.Tasks()
	out := make([]taskView, 0, len(tasks))
	for _, t := range tasks {
		v := taskView{ScheduledTask: t, Describe: cron.Describe(t.Schedule), NextRun: t.NextRun}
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
	_ = s.Store.RecordTaskRun(t.ID, time.Now(), 状态, 错误文本, t.NextRun)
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
	if t.Kind != "container" && t.Kind != "compose" {
		return "任务类型只能是 container 或 compose"
	}
	if strings.TrimSpace(t.Target) == "" {
		return "执行目标不能为空"
	}
	switch t.Action {
	case "start", "stop", "restart":
	default:
		return "动作只能是 start / stop / restart"
	}
	if _, err := cron.Parse(t.Schedule); err != nil {
		return "cron 表达式无效: " + err.Error()
	}
	return ""
}