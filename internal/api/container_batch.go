package api

import (
	"net/http"
	"os"
	"strings"

	"dockerman/internal/engine"
)

// containerBatch 批量启停/重启/强制停止/暂停/恢复。
func (s *Server) containerBatch(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs    []string `json:"ids"`
		Action string   `json:"action"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	switch req.Action {
	case "start", "stop", "restart", "kill", "pause", "unpause":
	default:
		writeError(w, http.StatusBadRequest, "不支持的批量操作: "+req.Action)
		return
	}
	if len(req.IDs) == 0 {
		writeError(w, http.StatusBadRequest, "没有选中容器")
		return
	}

	// 自身容器保护
	本机, _ := os.Hostname()
	containers, err := s.engine().ListContainers(r.Context(), true)
	if err != nil {
		engineError(w, err)
		return
	}
	byID := map[string]engine.Container{}
	for _, c := range containers {
		byID[c.ID] = c
	}

	ok, failed := 0, []string{}
	for _, id := range req.IDs {
		if strings.HasPrefix(id, 本机) || s.是自身容器(id) {
			failed = append(failed, id[:min(12, len(id))]+": 不能操作面板自身容器")
			continue
		}
		if err := s.engine().ContainerAction(r.Context(), id, req.Action); err != nil {
			failed = append(failed, id[:min(12, len(id))]+": "+err.Error())
			continue
		}
		ok++
	}
	_ = byID
	writeJSON(w, http.StatusOK, map[string]any{
		"message": "批量操作完成", "ok": ok, "failed": failed,
	})
}