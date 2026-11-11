package api

import (
	"context"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"time"
)

// 自更新:拉取新镜像后,借宿主机 Docker 重建本容器。
// 做法与 watchtower 一致 —— 派生一个一次性容器执行 docker compose up --force-recreate,
// 这样即使本进程被替换也不影响重建过程。

// SelfUpdateInfo 描述当前部署形态。
type SelfUpdateInfo struct {
	ContainerID string `json:"containerId"`
	Image       string `json:"image"`
	Revision    string `json:"revision"`
	Project     string `json:"project"`
	WorkingDir  string `json:"workingDir"`
	ConfigFile  string `json:"configFile"`
	CanUpdate   bool   `json:"canUpdate"`
	Reason      string `json:"reason,omitempty"`
}

// 通过容器自身标签定位 compose 部署信息。
func (s *Server) selfUpdateInfo(w http.ResponseWriter, r *http.Request) {
	info := SelfUpdateInfo{}
	hostname, _ := os.Hostname()
	containers, err := s.engine().ListContainers(r.Context(), true)
	if err != nil {
		engineError(w, err)
		return
	}
	for _, c := range containers {
		if !strings.HasPrefix(c.ID, hostname) && !strings.HasPrefix(hostname, c.ID[:min(len(c.ID), 12)]) {
			continue
		}
		info.ContainerID = c.ID
		info.Image = c.Image
		info.Project = c.Labels["com.docker.compose.project"]
		info.WorkingDir = c.Labels["com.docker.compose.project.working_dir"]
		info.ConfigFile = c.Labels["com.docker.compose.project.config_files"]
		info.Revision = c.Labels["org.opencontainers.image.revision"]
		break
	}
	if info.ContainerID == "" {
		info.Reason = "找不到当前容器(可能不是以容器方式运行)"
	} else if info.Project == "" || info.WorkingDir == "" {
		info.Reason = "当前容器不是由 docker compose 创建,无法自动重建;请手动执行 docker compose pull && up -d"
	} else {
		info.CanUpdate = true
	}
	writeJSON(w, http.StatusOK, info)
}

// selfUpdate 拉取镜像并重建容器。
func (s *Server) selfUpdate(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Image string `json:"image"`
	}
	_ = decodeJSON(r, &req)

	hostname, _ := os.Hostname()
	containers, err := s.engine().ListContainers(r.Context(), true)
	if err != nil {
		engineError(w, err)
		return
	}
	var 自身 *struct {
		ID, Image, Project, WorkingDir, ConfigFile string
	}
	for _, c := range containers {
		if strings.HasPrefix(c.ID, hostname) {
			自身 = &struct{ ID, Image, Project, WorkingDir, ConfigFile string }{
				ID: c.ID, Image: c.Image,
				Project:    c.Labels["com.docker.compose.project"],
				WorkingDir: c.Labels["com.docker.compose.project.working_dir"],
				ConfigFile: c.Labels["com.docker.compose.project.config_files"],
			}
			break
		}
	}
	if 自身 == nil {
		writeError(w, http.StatusBadRequest, "找不到当前容器,无法自更新")
		return
	}
	if 自身.Project == "" || 自身.WorkingDir == "" || 自身.ConfigFile == "" {
		writeError(w, http.StatusBadRequest, "当前容器不是由 docker compose 创建,请手动更新")
		return
	}
	// helper 容器用当前镜像启动即可(它只需要 docker CLI);真正的拉取交给 compose。
	镜像引用 := strings.TrimSpace(req.Image)
	if 镜像引用 == "" {
		// 「检查并更新」的语义是拉取 latest:compose pull 按文件里的 image 行执行,
		// 若文件里钉的是 sha tag,拉同一 tag 等于什么都不更新。所以这里把 image 行
		// 改成 <repo>:latest 再重建,按钮才名副其实。
		镜像引用 = repoLatest(自身.Image)
		if err := rewriteComposeImage(自身.ConfigFile, 镜像引用); err == nil {
			_ = 镜像引用
		} else {
			// 改写失败(只读挂载等)时退回当前镜像,并如实告知
			writeError(w, http.StatusBadRequest,
				"无法改写 compose 的 image 行为 latest(compose 目录不可写):"+err.Error())
			return
		}
	}
	if _, err := exec.LookPath("docker"); err != nil {
		writeError(w, http.StatusBadRequest, "容器内没有 docker CLI,无法自更新")
		return
	}

	// 派生一次性容器执行「拉取 + 重建」。它独立于本进程,即使本容器被替换也能跑完。
	// pull 交给 compose 按 compose 文件里的镜像引用执行,避免容器 Image 字段是镜像 ID 时拉不到。
	脚本 := "docker compose -p " + shellQuote(自身.Project) +
		" -f " + shellQuote(自身.ConfigFile) + " pull" +
		" && docker compose -p " + shellQuote(自身.Project) +
		" -f " + shellQuote(自身.ConfigFile) + " up -d --force-recreate"
	args := []string{
		"run", "--rm",
		"-v", "/var/run/docker.sock:/var/run/docker.sock",
		"-v", 自身.WorkingDir + ":" + 自身.WorkingDir,
		"-w", 自身.WorkingDir,
		"--entrypoint", "sh",
		镜像引用, "-c", 脚本,
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	go func() {
		defer cancel()
		out, err := exec.CommandContext(ctx, "docker", args...).CombinedOutput()
		if err != nil {
			// 重建失败时只能留痕:此时本进程多半已被替换,日志随旧容器消失。
			_ = os.WriteFile("/tmp/dockerman-self-update.log", out, 0o644)
		}
	}()

	writeJSON(w, http.StatusAccepted, map[string]any{
		"message": "已开始拉取镜像并重建容器,页面稍后会自动断开重连",
		"image":   镜像引用,
		"project": 自身.Project,
	})
}

func shellQuote(s string) string {
	return "'" + strings.ReplaceAll(s, "'", `'\''`) + "'"
}

// repoLatest 把任意镜像引用规整为 <repo>:latest(去掉 tag 或 digest)。
func repoLatest(ref string) string {
	ref = strings.TrimSpace(ref)
	if ref == "" {
		return ref
	}
	if i := strings.Index(ref, "@"); i >= 0 {
		ref = ref[:i]
	}
	// 最后一个冒号在最后一个斜杠之后,才是 tag
	lastSlash := strings.LastIndex(ref, "/")
	if c := strings.LastIndex(ref, ":"); c > lastSlash {
		ref = ref[:c]
	}
	return ref + ":latest"
}

// rewriteComposeImage 把 compose 文件里的 image: 行改成给定引用(保留其余内容)。
func rewriteComposeImage(path, image string) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	lines := strings.Split(string(b), "\n")
	改了 := false
	for i, l := range lines {
		t := strings.TrimSpace(l)
		if !strings.HasPrefix(t, "image:") {
			continue
		}
		// 只改本项目的镜像行,避免误改同文件里的其他服务
		if !strings.Contains(t, "dockerman") {
			continue
		}
		缩进 := l[:len(l)-len(strings.TrimLeft(l, " \t"))]
		lines[i] = 缩进 + "image: " + image
		改了 = true
	}
	if !改了 {
		return errors.New("compose 里没有找到 dockerman 的 image 行")
	}
	tmp := path + ".tmp-selfupdate"
	if err := os.WriteFile(tmp, []byte(strings.Join(lines, "\n")), 0o644); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}