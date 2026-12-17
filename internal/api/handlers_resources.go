package api

import (
	"context"
	"net/http"
	"strings"

	"dockerman/internal/common"
	"dockerman/internal/docker"
	"dockerman/internal/notify"
)

func (s *Server) errText(r *http.Request, err error) string {
	conn := s.conn(r)
	if conn.Error != "" {
		return conn.Error
	}
	if err != nil {
		return common.Redact(err.Error())
	}
	return ""
}

func (s *Server) handleImages(w http.ResponseWriter, r *http.Request) {
	// This is a live Docker snapshot; never replay a removed image row from an
	// intermediary cache while the page is refreshing after a delete/update.
	w.Header().Set("Cache-Control", "no-store, no-cache, must-revalidate")
	w.Header().Set("Pragma", "no-cache")
	conn := s.conn(r)
	rows, err := s.docker.ListImages(r.Context())
	if rows == nil {
		rows = []docker.ImageRow{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"connected": conn.Connected, "error": s.errText(r, err), "images": rows})
}

func (s *Server) handleImageDetail(w http.ResponseWriter, r *http.Request) {
	d, cs, err := s.docker.ImageDetail(r.Context(), r.PathValue("id"))
	if err != nil {
		fail(w, http.StatusNotFound, err.Error())
		return
	}
	containers := []map[string]any{}
	for _, c := range cs {
		containers = append(containers, map[string]any{"id": c.ID, "name": c.Name})
	}
	labels, err := s.docker.ImageLabels(r.Context(), d.ID)
	if err != nil {
		fail(w, http.StatusBadGateway, "读取镜像标签失败："+common.Redact(err.Error()))
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"detail": d, "containers": containers, "labels": labels,
	})
}

func (s *Server) handleImagePull(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Ref string `json:"ref"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	ref := strings.TrimSpace(in.Ref)
	if ref == "" {
		fail(w, http.StatusBadRequest, "镜像引用不能为空")
		return
	}
	runID, err := s.startOp(r.Context(), "image_pull", ref, func(ctx context.Context, emit func(string)) error {
		return s.updates.PullImage(ctx, ref, emit)
	})
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"run_id": runID})
}

func (s *Server) handleImageDelete(w http.ResponseWriter, r *http.Request) {
	defer s.invalidateDisk()
	id := r.PathValue("id")
	descs, err := s.docker.RemoveImage(r.Context(), id, boolParam(r, "force"), r.URL.Query().Get("expected_image_id"))
	deleted := []map[string]string{}
	for _, d := range descs {
		if strings.Contains(d, "标签") {
			deleted = append(deleted, map[string]string{"untagged": d, "deleted": ""})
		} else {
			deleted = append(deleted, map[string]string{"untagged": "", "deleted": d})
		}
	}
	errText := ""
	if err != nil {
		errText = err.Error()
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": deleted, "error": errText})
}

func (s *Server) handleVolumes(w http.ResponseWriter, r *http.Request) {
	conn := s.conn(r)
	rows, err := s.docker.ListVolumes(r.Context())
	// VolumeRow.Created is a string; the UI wants Unix seconds.
	views := []map[string]any{}
	for _, v := range rows {
		views = append(views, map[string]any{
			"name": v.Name, "driver": v.Driver, "mountpoint": v.Mountpoint,
			"created": parseCreated(v.Created), "labels": v.Labels,
			"ref_count": v.RefCount, "size": v.Size, "size_unknown": v.SizeUnknown,
			"used_by": v.UsedBy,
		})
	}
	if views == nil {
		views = []map[string]any{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"connected": conn.Connected, "error": s.errText(r, err), "volumes": views})
}

func (s *Server) handleVolumeDetail(w http.ResponseWriter, r *http.Request) {
	d, cs, err := s.docker.VolumeDetail(r.Context(), r.PathValue("name"))
	if err != nil {
		fail(w, http.StatusNotFound, err.Error())
		return
	}
	usedBy := []map[string]any{}
	for _, c := range cs {
		usedBy = append(usedBy, map[string]any{"id": c.ID, "name": c.Name, "state": c.State})
	}
	detail := map[string]any{
		"name": d.Name, "driver": d.Driver, "mountpoint": d.Mountpoint,
		"created": parseCreated(d.Created), "labels": d.Labels,
		"ref_count": d.RefCount, "size": d.Size, "size_unknown": d.SizeUnknown,
		"used_by": d.UsedBy,
	}
	writeJSON(w, http.StatusOK, map[string]any{"detail": detail, "used_by": usedBy})
}

func (s *Server) handleVolumeCreate(w http.ResponseWriter, r *http.Request) {
	defer s.invalidateDisk()
	var in struct {
		Name   string            `json:"name"`
		Driver string            `json:"driver"`
		Labels map[string]string `json:"labels"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	err := s.docker.CreateVolume(r.Context(), in.Name, in.Driver, in.Labels)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	s.db.Audit(r.Context(), s.auth.User(r), "volume.create", in.Name, "success")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "error": ""})
}

func (s *Server) handleVolumeDelete(w http.ResponseWriter, r *http.Request) {
	defer s.invalidateDisk()
	name := r.PathValue("name")
	err := s.docker.RemoveVolume(r.Context(), name, boolParam(r, "force"))
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	s.db.Audit(r.Context(), s.auth.User(r), "volume.remove", name, "success")
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "error": ""})
}

func (s *Server) handlePorts(w http.ResponseWriter, r *http.Request) {
	conn := s.conn(r)
	rows, err := s.docker.Ports(r.Context())
	if rows == nil {
		rows = []docker.PortRow{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"connected": conn.Connected, "error": s.errText(r, err), "port_rows": rows,
		"note": "仅 Docker 容器端口视图，不覆盖宿主机所有进程",
	})
}

func (s *Server) handleCleanupPreview(w http.ResponseWriter, r *http.Request) {
	cats, err := s.docker.CleanupPreview(r.Context())
	if cats == nil {
		cats = []docker.CleanupCategory{}
	}
	warning := "仅处理确认名单中仍符合条件的对象。多个镜像可能共享存储层，实际回收量可能低于估算。"
	if err != nil {
		warning += " 读取候选失败：" + common.Redact(err.Error())
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"disk": s.disk(r.Context()), "categories": cats, "warning": warning,
	})
}

func (s *Server) handleCleanupRun(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Categories []string               `json:"categories"`
		Targets    []docker.CleanupTarget `json:"targets"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if in.Targets == nil || len(in.Categories) == 0 {
		fail(w, http.StatusBadRequest, "缺少确认名单，请刷新页面后重新预览")
		return
	}
	cats := in.Categories
	runID, err := s.startOp(r.Context(), "cleanup", strings.Join(cats, ","), func(ctx context.Context, emit func(string)) error {
		return s.docker.CleanupRunSnapshot(ctx, cats, in.Targets, emit)
	})
	if err != nil {
		fail(w, http.StatusConflict, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"run_id": runID})
}

func (s *Server) handleNotifyGet(w http.ResponseWriter, r *http.Request) {
	results := s.notify.Results()
	if results == nil {
		results = []notify.Result{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"config": s.notify.Masked(), "results": results})
}

// toBoolMap accepts the UI's events field in either []string or map[string]bool form.
func toBoolMap(v any) map[string]bool {
	out := map[string]bool{}
	switch x := v.(type) {
	case map[string]any:
		for k, raw := range x {
			b, _ := raw.(bool)
			out[k] = b
		}
	case []any:
		for _, raw := range x {
			if s, ok := raw.(string); ok {
				out[s] = true
			}
		}
	}
	return out
}

func (s *Server) handleNotifyPut(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Enabled  bool   `json:"enabled"`
		URL      string `json:"url"`
		Events   any    `json:"events"`
		Pref     any    `json:"pref"`
		Instance string `json:"instance"`
		TestMode bool   `json:"test_mode"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	cfg := s.notify.Config()
	cfg.Enabled = in.Enabled
	cfg.Instance = strings.TrimSpace(in.Instance)
	cfg.TestMode = in.TestMode
	cfg.Events = toBoolMap(in.Events)
	cfg.Pref = toBoolMap(in.Pref)
	// SaveConfig keeps the old secret when URL is empty or masked.
	if in.URL != "" && !strings.Contains(in.URL, "****") {
		cfg.URL = in.URL
	}
	if err := s.notify.SaveConfig(r.Context(), cfg); err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "error": ""})
}

func (s *Server) handleNotifyTest(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.notify.Test(r.Context()))
}

func (s *Server) handleNotifySimulate(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Kind string `json:"kind"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, s.notify.TestSimulate(r.Context(), in.Kind))
}
