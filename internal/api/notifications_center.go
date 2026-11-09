package api

import (
	"net/http"
	"strconv"

	"dockerman/internal/store"
)

func (s *Server) listNotifications(w http.ResponseWriter, r *http.Request) {
	limit := 50
	if v, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && v > 0 && v <= 500 {
		limit = v
	}
	writeJSON(w, http.StatusOK, s.Store.Notifications(limit))
}

func (s *Server) notificationSummary(w http.ResponseWriter, _ *http.Request) {
	total, unread := s.Store.NotificationSummary()
	writeJSON(w, http.StatusOK, map[string]int{"total": total, "unread": unread})
}

func (s *Server) markNotificationRead(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil { writeError(w, http.StatusBadRequest, "无效的通知 ID"); return }
	if err := s.Store.MarkNotificationRead(id); err != nil {
		writeError(w, http.StatusNotFound, err.Error()); return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "已标记已读"})
}

func (s *Server) markAllNotificationsRead(w http.ResponseWriter, _ *http.Request) {
	if err := s.Store.MarkAllNotificationsRead(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error()); return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "全部已标记为已读"})
}

func (s *Server) deleteNotification(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil { writeError(w, http.StatusBadRequest, "无效的通知 ID"); return }
	if err := s.Store.DeleteNotification(id); err != nil {
		writeError(w, http.StatusNotFound, err.Error()); return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "通知已删除"})
}

func (s *Server) clearNotifications(w http.ResponseWriter, _ *http.Request) {
	if err := s.Store.ClearNotifications(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error()); return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "通知已清空"})
}

// systemEvents 返回近期系统事件(复用通知流),格式对齐原项目 /system/events。
func (s *Server) systemEvents(w http.ResponseWriter, r *http.Request) {
	limit := 20
	if v, err := strconv.Atoi(r.URL.Query().Get("limit")); err == nil && v > 0 && v <= 100 {
		limit = v
	}
	out := []map[string]any{}
	for _, n := range s.Store.Notifications(limit) {
		类型 := "info"
		if n.Type == "error" { 类型 = "error" } else if n.Type == "success" { 类型 = "success" } else if n.Type == "warning" { 类型 = "warning" }
		out = append(out, map[string]any{
			"id": n.ID, "type": 类型, "message": n.Message,
			"time": n.CreatedAt.Format("2006-01-02 15:04"),
			"timestamp": n.CreatedAt.UnixMilli(),
		})
	}
	writeJSON(w, http.StatusOK, out)
}

// emitNotification 写入一条系统通知,并按事件偏好向渠道推送。
func (s *Server) emitNotification(kind, category, title, message string) {
	n, err := s.Store.AddNotification(store.Notification{
		Type: kind, Category: category, Title: title, Message: message,
	})
	if err != nil { return }
	_ = n
	s.notifyAll(title, message, category)
}