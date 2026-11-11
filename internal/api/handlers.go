package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"

	"dockerman/internal/engine"
	"dockerman/internal/project"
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
	volumes, err := s.engine().ListVolumes(r.Context())
	if err != nil { volumes = nil }
	networks, err := s.engine().ListNetworks(r.Context())
	if err != nil { networks = nil }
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
		"images": len(images), "volumes": len(volumes), "networks": len(networks), "driver": info.Driver,
		"operatingSystem": info.OperatingSystem,
		"cpus": info.NCPU, "memory": info.MemTotal,
	})
}

func (s *Server) getSettings(w http.ResponseWriter, _ *http.Request) {
	e := s.engine()
	writeJSON(w, http.StatusOK, map[string]any{"engine": e.Host, "apiVersion": e.APIVer, "projectRoot": s.Projects.Root})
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
	if s.是自身容器(r.PathValue("id")) && action != "restart" {
		writeError(w, http.StatusBadRequest, "不能停止或删除面板自身容器")
		return
	}
	if err := s.engine().ContainerAction(r.Context(), r.PathValue("id"), action); err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, map[string]string{"message": "操作成功", "action": action})
}

func (s *Server) removeContainer(w http.ResponseWriter, r *http.Request) {
	if s.是自身容器(r.PathValue("id")) {
		writeError(w, http.StatusBadRequest, "不能删除面板自身容器")
		return
	}
	force := r.URL.Query().Get("force") == "true"
	if err := s.engine().RemoveContainer(r.Context(), r.PathValue("id"), force); err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, map[string]string{"message": "容器已删除"})
}

func (s *Server) containerLogs(w http.ResponseWriter, r *http.Request) {
	tail, _ := strconv.Atoi(r.URL.Query().Get("tail"))
	if tail <= 0 { tail = 200 }
	if tail > 5000 { tail = 5000 }
	text, err := s.engine().ContainerLogs(r.Context(), r.PathValue("id"), tail)
	if err != nil { engineError(w, err); return }
	if r.URL.Query().Get("download") == "1" {
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		w.Header().Set("Content-Disposition", `attachment; filename="container-logs.txt"`)
		_, _ = io.WriteString(w, text)
		return
	}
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
	原镜像 := req.Image
	拉取镜像 := ghcrResolve(读GHCR(s), 原镜像)
	加速 := 拉取镜像 != 原镜像
	if 加速 {
		_ = json.NewEncoder(w).Encode(map[string]string{"status": "GHCR 加速: " + 原镜像 + " → " + 拉取镜像})
		if flusher != nil { flusher.Flush() }
	}
	err := s.engine().PullImage(r.Context(), 拉取镜像, func(p engine.PullProgress) {
		_ = json.NewEncoder(w).Encode(p)
		if flusher != nil { flusher.Flush() }
	})
	if err != nil {
		_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		if flusher != nil { flusher.Flush() }
		return
	}
	// 加速拉取的是镜像源标签,拉成功后打回用户请求的 ghcr.io 原始标签。
	// 对齐原项目:改写不该让用户看到镜像源仓库名。
	if 加速 && !strings.Contains(原镜像, "@") {
		repo, tag := 拆分镜像引用(原镜像)
		if raw, e := s.engine().InspectImage(r.Context(), 拉取镜像); e == nil {
			var info struct{ ID string `json:"Id"` }
			if json.Unmarshal(raw, &info) == nil && info.ID != "" {
				if e := s.engine().TagImage(r.Context(), info.ID, repo, tag); e != nil {
					_ = json.NewEncoder(w).Encode(map[string]string{"status": "保留原始标签失败: " + e.Error()})
					if flusher != nil { flusher.Flush() }
				}
			}
		}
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

// getDaemonConfig 返回 daemon.json 当前内容、引擎实际生效的加速地址,以及能否就地修改。
func (s *Server) getDaemonConfig(w http.ResponseWriter, r *http.Request) {
	cfg, path, err := engine.ReadDaemonConfig()
	可写, 原因 := engine.DaemonConfigWritable()
	resp := map[string]any{
		"path":            path,
		"registryMirrors": cfg.RegistryMirrors,
		"proxies":         cfg.Proxies,
		"writable":        可写,
		"effectiveMirrors": s.engine().EffectiveMirrors(r.Context()),
	}
	if err != nil {
		resp["readError"] = err.Error()
	}
	if !可写 {
		resp["reason"] = 原因
		resp["hint"] = "容器运行时需要把宿主机的 /etc/docker 挂载进容器才能就地修改;否则请在宿主机上手动编辑 daemon.json 后重启 Docker。"
	}
	writeJSON(w, http.StatusOK, resp)
}

// putDaemonConfig 写入 registry-mirrors 与 proxies,保留 daemon.json 里其他配置。
func (s *Server) putDaemonConfig(w http.ResponseWriter, r *http.Request) {
	var req struct {
		RegistryMirrors *[]string         `json:"registryMirrors"`
		Proxies         map[string]string `json:"proxies"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if 可写, 原因 := engine.DaemonConfigWritable(); !可写 {
		writeError(w, http.StatusBadRequest, "daemon.json 不可写:"+原因)
		return
	}
	var mirrors []string
	if req.RegistryMirrors != nil {
		for _, m := range *req.RegistryMirrors {
			if m = strings.TrimSpace(m); m != "" {
				mirrors = append(mirrors, m)
			}
		}
		if mirrors == nil {
			mirrors = []string{}
		}
	}
	if err := engine.SaveDaemonConfig(mirrors, req.Proxies); err != nil {
		writeError(w, http.StatusInternalServerError, "写入 daemon.json 失败:"+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"message": "已写入 daemon.json,需要重启 Docker 服务后生效",
		"restartRequired": true,
	})
}

// createContainer 按要求创建容器(不会自动启动)。
func (s *Server) createContainer(w http.ResponseWriter, r *http.Request) {
	var req engine.CreateContainerRequest
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	if strings.TrimSpace(req.Image) == "" { writeError(w, http.StatusBadRequest, "镜像不能为空"); return }
	id, err := s.engine().CreateContainer(r.Context(), req)
	if err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusCreated, map[string]string{"message": "容器已创建", "id": id})
}

func (s *Server) createVolume(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name   string `json:"name"`
		Driver string `json:"driver"`
	}
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	if strings.TrimSpace(req.Name) == "" { writeError(w, http.StatusBadRequest, "卷名称不能为空"); return }
	if err := s.engine().CreateVolume(r.Context(), req.Name, req.Driver); err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusCreated, map[string]string{"message": "数据卷已创建"})
}

func (s *Server) createNetwork(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name    string `json:"name"`
		Driver  string `json:"driver"`
		Subnet  string `json:"subnet"`
		Gateway string `json:"gateway"`
	}
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	if strings.TrimSpace(req.Name) == "" { writeError(w, http.StatusBadRequest, "网络名称不能为空"); return }
	if err := s.engine().CreateNetwork(r.Context(), req.Name, req.Driver, req.Subnet, req.Gateway); err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusCreated, map[string]string{"message": "网络已创建"})
}

// prune 清理指定类型的未使用资源。
func (s *Server) prune(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kind string `json:"kind"`
	}
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	res, err := s.engine().Prune(r.Context(), req.Kind)
	if err != nil { engineError(w, err); return }
	writeJSON(w, http.StatusOK, map[string]any{
		"message":        "清理完成",
		"deleted":        len(res.Deleted),
		"spaceReclaimed": res.SpaceReclaimed,
	})
}

// listProjects 扫描项目根目录,并用 Docker 里 compose 项目的标签补运行状态。
func (s *Server) listProjects(w http.ResponseWriter, r *http.Request) {
	items, err := s.Projects.Scan()
	if err != nil { writeError(w, http.StatusInternalServerError, "扫描项目目录失败: "+err.Error()); return }
	s.fillProjectStatus(r.Context(), items)
	writeJSON(w, http.StatusOK, items)
}

// fillProjectStatus 用容器的 com.docker.compose.project 标签统计每个项目的容器数。
func (s *Server) fillProjectStatus(ctx context.Context, items []project.Project) {
	containers, err := s.engine().ListContainers(ctx, true)
	if err != nil {
		for i := range items { items[i].Status = "未知" }
		return
	}
	byProject := map[string][2]int{} // [容器数, 运行数]
	for _, c := range containers {
		name := c.Labels["com.docker.compose.project"]
		if name == "" { continue }
		cur := byProject[name]
		cur[0]++
		if c.State == "running" { cur[1]++ }
		byProject[name] = cur
	}
	for i := range items {
		v, ok := byProject[items[i].Name]
		items[i].Containers, items[i].Running = v[0], v[1]
		switch {
		case !ok || v[0] == 0:
			items[i].Status = "未部署"
		case v[1] == v[0]:
			items[i].Status = "运行中"
		case v[1] == 0:
			items[i].Status = "已停止"
		default:
			items[i].Status = "部分运行"
		}
	}
}

func (s *Server) createProject(w http.ResponseWriter, r *http.Request) {
	var req struct { Name string `json:"name"`; Compose string `json:"compose"` }
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	p, err := s.Projects.Create(strings.TrimSpace(req.Name), req.Compose)
	if errors.Is(err, project.ErrInvalidName) { writeError(w, http.StatusBadRequest, "项目名称无效(仅字母数字与 . _ -,不能以符号开头)"); return }
	if err != nil {
		if strings.Contains(err.Error(), "已存在") { writeError(w, http.StatusConflict, err.Error()); return }
		writeError(w, http.StatusInternalServerError, err.Error()); return
	}
	writeJSON(w, http.StatusCreated, p)
}

func (s *Server) getProject(w http.ResponseWriter, r *http.Request) {
	p, err := s.Projects.Get(r.PathValue("name"))
	if errors.Is(err, project.ErrInvalidName) { writeError(w, http.StatusBadRequest, err.Error()); return }
	if err != nil { writeError(w, http.StatusNotFound, "项目不存在"); return }
	s.fillProjectStatus(r.Context(), []project.Project{p})
	writeJSON(w, http.StatusOK, p)
}

func (s *Server) getProjectCompose(w http.ResponseWriter, r *http.Request) {
	content, err := s.Projects.ReadCompose(r.PathValue("name"))
	if errors.Is(err, project.ErrInvalidName) { writeError(w, http.StatusBadRequest, err.Error()); return }
	if err != nil { writeError(w, http.StatusNotFound, "项目不存在或无法读取 compose"); return }
	writeJSON(w, http.StatusOK, map[string]string{"compose": content})
}

func (s *Server) saveProjectCompose(w http.ResponseWriter, r *http.Request) {
	var req struct { Compose string `json:"compose"` }
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	if err := s.Projects.SaveCompose(r.PathValue("name"), req.Compose); err != nil {
		writeError(w, http.StatusBadRequest, err.Error()); return
	}
	// 保存成功后留一份配置历史,便于回滚
	s.applySnapshot(r.PathValue("name"), req.Compose)
	writeJSON(w, http.StatusOK, map[string]string{"message": "编排内容已保存"})
}

// projectAction 调用 docker compose CLI。CLI 不可用时明确报错,不假装成功。
func (s *Server) projectAction(w http.ResponseWriter, r *http.Request) {
	name, action := r.PathValue("name"), r.PathValue("action")
	if action != "start" && action != "stop" && action != "restart" {
		writeError(w, http.StatusBadRequest, "不支持的操作"); return
	}
	p, err := s.Projects.Get(name)
	if err != nil { writeError(w, http.StatusNotFound, "项目不存在"); return }
	if _, err := exec.LookPath("docker"); err != nil {
		writeError(w, http.StatusBadRequest, "未找到 docker 命令,无法执行编排操作"); return
	}
	args := append([]string{"compose", "-p", p.Name, "-f", p.ComposeFile}, actionToComposeArgs(action)...)
	cmd := exec.CommandContext(r.Context(), "docker", args...)
	cmd.Dir = filepath.Dir(p.ComposeFile)
	out, err := cmd.CombinedOutput()
	if err != nil {
		writeError(w, http.StatusBadGateway, "编排命令执行失败: "+string(out)); return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "操作成功", "output": string(out)})
}

func actionToComposeArgs(a string) []string {
	switch a {
	case "start": return []string{"up", "-d"}
	case "restart": return []string{"restart"}
	default: return []string{"down"}
	}
}

func (s *Server) deleteProject(w http.ResponseWriter, r *http.Request) {
	if err := s.Projects.Remove(r.PathValue("name")); err != nil {
		writeError(w, http.StatusNotFound, "项目不存在或无法删除: "+err.Error()); return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "项目已删除(仅移除 compose 文件)"})
}

