package api

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"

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
	// 真实 NAS/新版本 Docker 的 /images/json 常把 Containers 返回 -1(未统计)。
	// 用容器列表的 ImageID 交集回填真实引用数,避免镜像页把在用镜像全判成「未使用」。
	if containers, e := s.engine().ListContainers(r.Context(), true); e == nil {
		useCount := map[string]int{}
		for _, ct := range containers {
			if ct.ImageID != "" { useCount[ct.ImageID]++ }
		}
		for i := range out {
			out[i].Containers = useCount[out[i].ID]
		}
	}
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
// 对齐原项目 getDockerProxy:先做设备探测,探测不到时自动降级为只读(canUpdate*=false),
// UI 仍展示已有配置但不提供保存,而不是要求用户手动挂载 /etc/docker。
func (s *Server) getDaemonConfig(w http.ResponseWriter, r *http.Request) {
	cfg, path, err := engine.ReadDaemonConfig()
	可写, 原因 := engine.DaemonConfigWritable()
	info, 探测失败 := s.engine().Info(r.Context())
	设备可用 := 探测失败 == nil && info.OperatingSystem != ""
	resp := map[string]any{
		"path":            path,
		"registryMirrors": cfg.RegistryMirrors,
		"proxies":         cfg.Proxies,
		"writable":        可写 && 设备可用,
		"canUpdateMirrors": 可写 && 设备可用,
		"canUpdateProxy":   可写 && 设备可用,
		"deviceDetected":    设备可用,
		"effectiveMirrors": s.engine().EffectiveMirrors(r.Context()),
	}
	if !设备可用 {
		resp["reason"] = "设备探测不可用,当前仅展示已有配置"
		resp["hint"] = "无法连接 Docker 引擎探测设备,恢复连接后可保存。"
	} else if !可写 {
		resp["reason"] = 原因
		resp["hint"] = "当前设备未开放 daemon.json 写权限,仅展示已有配置;请在宿主机上手动编辑后重启 Docker。"
	}
	if err != nil {
		resp["readError"] = err.Error()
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

// listProjects 扫描项目根目录,并合并运行中容器的 compose 标签发现项目(对齐原项目)。
// NAS 上项目根目录常挂载到不同路径,目录扫描可能为空;此时容器标签是唯一真相。
func (s *Server) listProjects(w http.ResponseWriter, r *http.Request) {
	items, err := s.Projects.Scan()
	if err != nil { writeError(w, http.StatusInternalServerError, "扫描项目目录失败: "+err.Error()); return }

	found := s.composeProjectsFromContainers(r.Context())
	// 标签里的 config_files 才是「正在运行的那份 compose」的真相。
	// 同名项目若目录扫描也命中(可能是残留/重复目录),一律以标签为准,
	// 否则面板会去编辑另一份文件,用户改了却不生效。
	for i := range items {
		if info, ok := found[items[i].Name]; ok && info.ConfigFile != "" {
			items[i].ComposeFile = info.ConfigFile
			if info.WorkingDir != "" { items[i].Root = info.WorkingDir }
		}
	}
	seen := map[string]bool{}
	for i := range items { seen[items[i].Name] = true }
	for name, info := range found {
		if seen[name] { continue }
		items = append(items, project.Project{
			Name: name, Root: info.WorkingDir, ComposeFile: info.ConfigFile,
			UpdatedAt: time.Now(),
		})
	}
	sort.Slice(items, func(i, j int) bool { return items[i].Name < items[j].Name })
	s.fillProjectStatus(r.Context(), items)
	writeJSON(w, http.StatusOK, items)
}

type composeProjectInfo struct {
	ConfigFile string
	WorkingDir string
}

// composeProjectsFromContainers 从 com.docker.compose.* 标签发现编排项目。
func (s *Server) composeProjectsFromContainers(ctx context.Context) map[string]composeProjectInfo {
	out := map[string]composeProjectInfo{}
	containers, err := s.engine().ListContainers(ctx, true)
	if err != nil { return out }
	for _, c := range containers {
		name := c.Labels["com.docker.compose.project"]
		if name == "" { continue }
		if _, ok := out[name]; !ok {
			out[name] = composeProjectInfo{
				ConfigFile: c.Labels["com.docker.compose.project.config_files"],
				WorkingDir: c.Labels["com.docker.compose.project.working_dir"],
			}
		}
	}
	return out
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
	name := r.PathValue("name")
	p, err := s.Projects.Get(name)
	if err != nil {
		// 目录里没有(或同名残留),但容器标签里有 => 用标签信息
		if info, ok := s.composeProjectsFromContainers(r.Context())[name]; ok {
			p = project.Project{Name: name, Root: info.WorkingDir, ComposeFile: info.ConfigFile}
			err = nil
		}
	}
	if errors.Is(err, project.ErrInvalidName) { writeError(w, http.StatusBadRequest, err.Error()); return }
	if err != nil { writeError(w, http.StatusNotFound, "项目不存在"); return }
	if 配置, e := s.resolvedComposePath(r.Context(), name); e == nil {
		p.ComposeFile = 配置
		if b, e2 := os.ReadFile(配置); e2 == nil { p.Services = countServicesText(string(b)) }
	}
	s.fillProjectStatus(r.Context(), []project.Project{p})
	writeJSON(w, http.StatusOK, p)
}

// countServicesText 计 compose 里 services 下的服务数(与 project 包同一规则)。
func countServicesText(content string) int {
	inServices, base, n := false, -1, 0
	for _, raw := range strings.Split(content, "\n") {
		t := strings.TrimSpace(raw)
		if t == "" || strings.HasPrefix(t, "#") { continue }
		ind := len(raw) - len(strings.TrimLeft(raw, " "))
		if !inServices {
			if strings.HasPrefix(t, "services:") { inServices, base = true, ind }
			continue
		}
		if ind <= base { break }
		if ind == base+2 && strings.HasSuffix(t, ":") { n++ }
	}
	return n
}

// composeFilesOf 把标签里的 config_files(可能是逗号分隔的覆盖链)规整为路径列表。
func composeFilesOf(raw string) []string {
	out := []string{}
	for _, f := range strings.Split(raw, ",") {
		if f = strings.TrimSpace(f); f != "" {
			out = append(out, f)
		}
	}
	return out
}

// resolvedComposePath 解析某项目「正在运行的那份 compose」文件路径:
// 优先用容器标签里的宿主路径(NAS 同路径读写挂载后可直接读写),
// 其次退回项目根目录扫描结果。只接受标签/本地扫描给出的路径,不接受请求方传入。
func (s *Server) resolvedComposePath(ctx context.Context, name string) (string, error) {
	if info, ok := s.composeProjectsFromContainers(ctx)[name]; ok {
		for _, f := range composeFilesOf(info.ConfigFile) {
			if _, err := os.Stat(f); err == nil {
				return f, nil
			}
		}
		if info.ConfigFile != "" { return "", errors.New("compose 文件在容器内不可读: " + info.ConfigFile) }
	}
	p, err := s.Projects.Get(name)
	if err != nil { return "", err }
	return p.ComposeFile, nil
}

func (s *Server) getProjectCompose(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	构建错误 := error(nil)
	路径, err := s.resolvedComposePath(r.Context(), name)
	if err == nil {
		if b, e := os.ReadFile(路径); e == nil {
			writeJSON(w, http.StatusOK, map[string]string{"compose": string(b), "file": 路径})
			return
		} else { 构建错误 = e }
	} else { 构建错误 = err }
	if errors.Is(构建错误, project.ErrInvalidName) {
		writeError(w, http.StatusBadRequest, 构建错误.Error()); return
	}
	writeError(w, http.StatusNotFound, "项目不存在或无法读取 compose")
}

func (s *Server) saveProjectCompose(w http.ResponseWriter, r *http.Request) {
	var req struct { Compose string `json:"compose"` }
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	name := r.PathValue("name")
	// 写到「正在运行的那份 compose」,而不是同名残留目录里的另一份。
	路径, err := s.resolvedComposePath(r.Context(), name)
	if err != nil {
		if errors.Is(err, project.ErrInvalidName) { writeError(w, http.StatusBadRequest, err.Error()); return }
		writeError(w, http.StatusNotFound, "项目不存在: "+err.Error()); return
	}
	if err := os.WriteFile(路径, []byte(req.Compose), 0o644); err != nil {
		writeError(w, http.StatusBadRequest, "写入 compose 失败: "+err.Error()); return
	}
	// 保存成功后留一份配置历史,便于回滚
	s.applySnapshot(name, req.Compose)
	writeJSON(w, http.StatusOK, map[string]string{"message": "编排内容已保存", "file": 路径})
}

// projectAction 调用 docker compose CLI。CLI 不可用时明确报错,不假装成功。
func (s *Server) projectAction(w http.ResponseWriter, r *http.Request) {
	name, action := r.PathValue("name"), r.PathValue("action")
	if action != "start" && action != "stop" && action != "restart" {
		writeError(w, http.StatusBadRequest, "不支持的操作"); return
	}
	p, err := s.Projects.Get(name)
	if err != nil { writeError(w, http.StatusNotFound, "项目不存在"); return }
	配置, err := s.resolvedComposePath(r.Context(), name)
	if err != nil { 配置 = p.ComposeFile }
	if _, err := exec.LookPath("docker"); err != nil {
		writeError(w, http.StatusBadRequest, "未找到 docker 命令,无法执行编排操作"); return
	}
	args := append([]string{"compose", "-p", p.Name, "-f", 配置}, actionToComposeArgs(action)...)
	cmd := exec.CommandContext(r.Context(), "docker", args...)
	cmd.Dir = filepath.Dir(配置)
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

