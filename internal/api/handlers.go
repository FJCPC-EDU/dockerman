package api

import (
	"encoding/json"
	"net/http"
	"os/exec"
	"strconv"
	"strings"

	"dockerman/internal/engine"
	"dockerman/internal/store"
)

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	v, err := s.engine().Ping(r.Context())
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"ok": false, "engine": "未连接", "error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "engine": v.Version, "apiVersion": v.APIVersion})
}

func (s *Server) overview(w http.ResponseWriter, r *http.Request) {
	containers, err := s.engine().ListContainers(r.Context(), true)
	if err != nil { engineError(w, err); return }
	images, err := s.engine().ListImages(r.Context())
	if err != nil { engineError(w, err); return }
	info, err := s.engine().Info(r.Context())
	if err != nil { engineError(w, err); return }
	v, _ := s.engine().Ping(r.Context())
	running, paused, stopped := 0, 0, 0
	for _, c := range containers {
		switch c.State {
		case "running": running++
		case "paused": paused++
		default: stopped++
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"engineVersion": v.Version,
		"os": v.OS, "arch": v.Arch,
		"containers": len(containers), "running": running, "paused": paused, "stopped": stopped,
		"images": len(images), "driver": info.Driver,
		"operatingSystem": info.OperatingSystem,
		"cpus": info.NCPU, "memory": info.MemTotal,
	})
}

func (s *Server) getSettings(w http.ResponseWriter, _ *http.Request) {
	e := s.engine()
	writeJSON(w, http.StatusOK, map[string]any{"engine": e.Host, "apiVersion": e.APIVer})
}

func (s *Server) putSettings(w http.ResponseWriter, r *http.Request) {
	var req struct { Engine string `json:"engine"` }
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	c, err := engine.New(req.Engine)
	if err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	if _, err := c.Ping(r.Context()); err != nil { engineError(w, err); return }
	s.mu.Lock(); s.Engine = c; s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"engine": c.Host, "apiVersion": c.APIVer})
}

func (s *Server) listContainers(w http.ResponseWriter, r *http.Request) {
	all := r.URL.Query().Get("all") != "false"
	out, err := s.engine().ListContainers(r.Context(), all)
	if err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) getContainer(w http.ResponseWriter, r *http.Request) {
	out, err := s.engine().InspectContainer(r.Context(), r.PathValue("id"))
	if err != nil { engineError(w, err); return }
	w.WriteHeader(http.StatusOK); _, _ = w.Write(out)
}

func (s *Server) containerAction(w http.ResponseWriter, r *http.Request) {
	action := r.PathValue("action")
	if err := s.engine().ContainerAction(r.Context(), r.PathValue("id"), action); err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, map[string]string{"message": "操作成功", "action": action})
}

func (s *Server) removeContainer(w http.ResponseWriter, r *http.Request) {
	force := r.URL.Query().Get("force") == "true"
	if err := s.engine().RemoveContainer(r.Context(), r.PathValue("id"), force); err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, map[string]string{"message": "容器已删除"})
}

func (s *Server) containerLogs(w http.ResponseWriter, r *http.Request) {
	tail, _ := strconv.Atoi(r.URL.Query().Get("tail"))
	if tail <= 0 { tail = 200 }
	text, err := s.engine().ContainerLogs(r.Context(), r.PathValue("id"), tail)
	if err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, map[string]string{"logs": text})
}

func (s *Server) listImages(w http.ResponseWriter, r *http.Request) {
	out, err := s.engine().ListImages(r.Context())
	if err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) getImage(w http.ResponseWriter, r *http.Request) {
	out, err := s.engine().InspectImage(r.Context(), r.PathValue("id"))
	if err != nil { engineError(w, err); return }
	w.WriteHeader(http.StatusOK); _, _ = w.Write(out)
}

func (s *Server) pullImage(w http.ResponseWriter, r *http.Request) {
	var req struct { Image string `json:"image"` }
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	if strings.TrimSpace(req.Image) == "" { writeError(w, http.StatusBadRequest, "镜像名称不能为空"); return }
	w.Header().Set("Content-Type", "application/x-ndjson; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
	flusher, _ := w.(http.Flusher)
	err := s.engine().PullImage(r.Context(), req.Image, func(p engine.PullProgress) {
		_ = json.NewEncoder(w).Encode(p)
		if flusher != nil { flusher.Flush() }
	})
	if err != nil {
		_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		if flusher != nil { flusher.Flush() }
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]string{"status": "拉取完成"})
	if flusher != nil { flusher.Flush() }
}

func (s *Server) tagImage(w http.ResponseWriter, r *http.Request) {
	var req struct { Repo string `json:"repo"`; Tag string `json:"tag"` }
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	if strings.TrimSpace(req.Repo) == "" { writeError(w, http.StatusBadRequest, "仓库名不能为空"); return }
	if err := s.engine().TagImage(r.Context(), r.PathValue("id"), req.Repo, req.Tag); err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, map[string]string{"message": "标签已添加"})
}

func (s *Server) removeImage(w http.ResponseWriter, r *http.Request) {
	force := r.URL.Query().Get("force") == "true"
	if err := s.engine().RemoveImage(r.Context(), r.PathValue("id"), force); err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, map[string]string{"message": "镜像已删除"})
}

func (s *Server) listVolumes(w http.ResponseWriter, r *http.Request) {
	out, err := s.engine().ListVolumes(r.Context())
	if err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) removeVolume(w http.ResponseWriter, r *http.Request) {
	if err := s.engine().RemoveVolume(r.Context(), r.PathValue("name")); err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, map[string]string{"message": "卷已删除"})
}

func (s *Server) listNetworks(w http.ResponseWriter, r *http.Request) {
	out, err := s.engine().ListNetworks(r.Context())
	if err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) removeNetwork(w http.ResponseWriter, r *http.Request) {
	if err := s.engine().RemoveNetwork(r.Context(), r.PathValue("id")); err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, map[string]string{"message": "网络已删除"})
}

func (s *Server) listProjects(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, s.Store.List())
}

func (s *Server) createProject(w http.ResponseWriter, r *http.Request) {
	var req struct { Name string `json:"name"`; Compose string `json:"compose"` }
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || strings.ContainsAny(req.Name, "/\\..") {
		writeError(w, http.StatusBadRequest, "项目名称无效(不能为空或含路径字符)"); return
	}
	if strings.TrimSpace(req.Compose) == "" { writeError(w, http.StatusBadRequest, "编排内容不能为空"); return }
	if _, ok := s.Store.Get(req.Name); ok { writeError(w, http.StatusConflict, "项目已存在"); return }
	p := store.Project{Name: req.Name, Compose: req.Compose, Status: "未部署"}
	if err := s.Store.Put(p); err != nil { writeError(w, http.StatusInternalServerError, err.Error()); return }
	writeJSON(w, http.StatusCreated, p)
}

func (s *Server) getProject(w http.ResponseWriter, r *http.Request) {
	p, ok := s.Store.Get(r.PathValue("name"))
	if !ok { writeError(w, http.StatusNotFound, "项目不存在"); return }
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) updateProject(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	p, ok := s.Store.Get(name)
	if !ok { writeError(w, http.StatusNotFound, "项目不存在"); return }
	var req struct { Compose string `json:"compose"` }
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	if strings.TrimSpace(req.Compose) == "" { writeError(w, http.StatusBadRequest, "编排内容不能为空"); return }
	p.Compose = req.Compose
	if err := s.Store.Put(p); err != nil { writeError(w, http.StatusInternalServerError, err.Error()); return }
	writeJSON(w, http.StatusOK, p)
}

// projectAction 调用 docker compose CLI。CLI 不可用时明确报错,不假装成功。
func (s *Server) projectAction(w http.ResponseWriter, r *http.Request) {
	name, action := r.PathValue("name"), r.PathValue("action")
	if action != "start" && action != "stop" { writeError(w, http.StatusBadRequest, "不支持的操作"); return }
	p, ok := s.Store.Get(name)
	if !ok { writeError(w, http.StatusNotFound, "项目不存在"); return }
	if _, err := exec.LookPath("docker"); err != nil {
		writeError(w, http.StatusBadRequest, "未找到 docker 命令,无法执行编排部署"); return
	}
	args := append([]string{"compose", "-p", name, "-f", "-"}, actionToComposeArgs(action)...)
	cmd := exec.CommandContext(r.Context(), "docker", args...)
	cmd.Stdin = strings.NewReader(p.Compose)
	out, err := cmd.CombinedOutput()
	if err != nil {
		writeError(w, http.StatusBadGateway, "编排命令执行失败: "+string(out)); return
	}
	status := map[string]string{"start": "运行中", "stop": "已停止"}[action]
	_ = s.Store.SetStatus(name, status)
	writeJSON(w, http.StatusOK, map[string]string{"message": "操作成功", "status": status, "output": string(out)})
}

func actionToComposeArgs(a string) []string {
	if a == "start" { return []string{"up", "-d"} }
	return []string{"down"}
}

func (s *Server) deleteProject(w http.ResponseWriter, r *http.Request) {
	if err := s.Store.Delete(r.PathValue("name")); err != nil { writeError(w, http.StatusNotFound, err.Error()); return }
	writeJSON(w, http.StatusOK, map[string]string{"message": "项目已删除"})
}

