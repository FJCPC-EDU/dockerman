package api

import (
	"net/http"
	"strings"
)

// KV 设置:通用键值存储,用于保存 UI 偏好(主题、侧边栏显隐、分类等)。
// 对齐原项目 /settings/kv/:key 的行为。

func (s *Server) getKV(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimSpace(r.PathValue("key"))
	if key == "" {
		writeError(w, http.StatusBadRequest, "缺少设置键")
		return
	}
	value, ok := s.Store.GetKV(key)
	writeJSON(w, http.StatusOK, map[string]any{"key": key, "value": value, "exists": ok})
}

func (s *Server) setKV(w http.ResponseWriter, r *http.Request) {
	key := strings.TrimSpace(r.PathValue("key"))
	if key == "" {
		writeError(w, http.StatusBadRequest, "缺少设置键")
		return
	}
	var req struct {
		Value string `json:"value"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.Store.SetKV(key, req.Value); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"message": "已保存", "key": key, "value": req.Value})
}

func (s *Server) listKV(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.Store.AllKV())
}