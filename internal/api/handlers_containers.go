package api

import (
	"fmt"
	"net/http"

	"dockerman/internal/common"
	"dockerman/internal/docker"
)

func (s *Server) handleContainers(w http.ResponseWriter, r *http.Request) {
	conn := s.conn(r)
	list := s.docker.ListContainers
	if r.URL.Query().Get("size") == "1" {
		list = s.docker.ListContainersWithSize
	}
	rows, err := list(r.Context())
	if rows == nil {
		rows = []docker.ContainerRow{}
	}
	errText := conn.Error
	if err != nil && errText == "" {
		errText = common.Redact(err.Error())
	}
	writeJSON(w, http.StatusOK, map[string]any{"connected": conn.Connected, "error": errText, "containers": rows})
}

func (s *Server) handleContainerDetail(w http.ResponseWriter, r *http.Request) {
	d, err := s.docker.ContainerDetail(r.Context(), r.PathValue("id"))
	if err != nil {
		fail(w, http.StatusNotFound, err.Error())
		return
	}
	// The UI expects a flat 8-field "detail" plus the rest at top level.
	detail := map[string]any{
		"id": d.ID, "name": d.Name, "image": d.Image, "state": d.State,
		"status": d.Status, "health": d.Health,
		"created": parseCreated(d.Created), "command": d.Command,
	}
	if d.Mounts == nil {
		d.Mounts = []map[string]any{}
	}
	if d.Networks == nil {
		d.Networks = map[string]any{}
	}
	if d.Ports == nil {
		d.Ports = []docker.PortRow{}
	}
	if d.Labels == nil {
		d.Labels = map[string]string{}
	}
	if d.RestartPolicy == nil {
		d.RestartPolicy = map[string]any{}
	}
	if d.Env == nil {
		d.Env = []map[string]string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"detail": detail, "mounts": d.Mounts, "networks": d.Networks, "ports": d.Ports,
		"labels": d.Labels, "restart_policy": d.RestartPolicy, "env": d.Env,
		"compose_project": d.ComposeProject, "protected": d.Protected,
	})
}

func (s *Server) handleContainerOp(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Op    string `json:"op"`
		Force bool   `json:"force"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	switch in.Op {
	case "start", "stop", "restart", "remove":
	default:
		fail(w, http.StatusBadRequest, "未知容器操作："+in.Op)
		return
	}
	id := r.PathValue("id")
	unlock, ok := s.lockResource("container_"+in.Op, id)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": "同一容器已有操作正在执行，请稍后重试"})
		return
	}
	defer unlock()
	defer s.invalidateDisk()
	err := s.docker.ContainerOp(r.Context(), id, in.Op, in.Force)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	s.db.Audit(r.Context(), s.auth.User(r), "container."+in.Op, id, "success")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "error": ""})
}

func (s *Server) handleContainerLogs(w http.ResponseWriter, r *http.Request) {
	tail := intParam(r, "tail", 200)
	lines, err := s.docker.ContainerLogs(r.Context(), r.PathValue("id"), tail, boolParam(r, "timestamps"))
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if lines == nil {
		lines = []string{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"lines": lines})
}

func (s *Server) handleContainerStream(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		fail(w, http.StatusInternalServerError, "当前服务器不支持流式响应")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	tail := intParam(r, "tail", 50)
	ctx := r.Context()
	send := func(line string) bool {
		select {
		case <-ctx.Done():
			return false
		default:
		}
		_, err := fmt.Fprintf(w, "data: %s\n\n", line)
		if err != nil {
			return false
		}
		flusher.Flush()
		return true
	}
	_ = s.docker.StreamLogs(ctx, r.PathValue("id"), tail, boolParam(r, "timestamps"), send)
}

func (s *Server) handleContainerStats(w http.ResponseWriter, r *http.Request) {
	v, err := s.docker.ContainerStats(r.Context(), r.PathValue("id"))
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{
			"cpu_percent": float64(0), "mem_bytes": uint64(0), "mem_limit": uint64(0),
			"net_rx": uint64(0), "net_tx": uint64(0), "io_read": uint64(0), "io_write": uint64(0),
			"available": false,
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"cpu_percent": derefF(v.CPUPercent), "mem_bytes": derefU(v.MemBytes), "mem_limit": derefU(v.MemLimit),
		"net_rx": v.NetRX, "net_tx": v.NetTX, "io_read": v.IORead, "io_write": v.IOWrite,
		"available": v.Available,
	})
}
