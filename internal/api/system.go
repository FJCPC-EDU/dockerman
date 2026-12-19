package api

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"
)

// Build identity is injected by Dockerfile, and survives a mutable latest tag.
var Version = "0.8.29"
var Commit = "unknown"

func (s *Server) handleSystem(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	writeJSON(w, http.StatusOK, map[string]any{
		"version": Version, "commit": Commit,
		"default_update_image": DefaultSelfUpdateImage,
		"self_update": s.docker.SelfUpdateInfo(ctx),
	})
}

// DefaultSelfUpdateImage is the only implicit target. Build-time repository
// metadata does not follow transferred repositories, so keep the supported
// registry in one place for both the API and its web client.
const DefaultSelfUpdateImage = "ghcr.io/fjcpc-edu/dockerman:latest"

type selfUpdateInput struct {
	Image                  string `json:"image"`
	RegistryUsername       string `json:"registry_username"`
	RegistryPassword       string `json:"registry_password"`
	ExpectedContainerID    string `json:"expected_container_id"`
	ExpectedCurrentImageID string `json:"expected_current_image_id"`
	ExpectedRemoteImageID  string `json:"expected_remote_image_id"`
}

func decodeSelfUpdateInput(r *http.Request) (selfUpdateInput, error) {
	var in selfUpdateInput
	if err := decode(r, &in); err != nil {
		return in, err
	}
	in.Image = strings.TrimSpace(in.Image)
	if in.Image == "" || len(in.Image) > 512 || len(in.RegistryUsername) > 256 || len(in.RegistryPassword) > 8192 {
		return in, errors.New("请填写有效的 DockerMan 镜像引用；凭据长度超出限制")
	}
	if (in.RegistryUsername == "") != (in.RegistryPassword == "") {
		return in, errors.New("镜像仓库用户名和密码须同时填写")
	}
	return in, nil
}

func (s *Server) handleSystemUpdateCheck(w http.ResponseWriter, r *http.Request) {
	in, err := decodeSelfUpdateInput(r)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	info := s.docker.SelfUpdateInfo(ctx)
	if !info.Available {
		fail(w, http.StatusConflict, info.Reason)
		return
	}
	check, err := s.docker.CheckSelfUpdate(ctx, in.Image, in.RegistryUsername, in.RegistryPassword, s.updates.RegistrySettings())
	if err != nil {
		fail(w, http.StatusBadGateway, "检查更新失败："+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, check)
}

func (s *Server) handleSystemUpdate(w http.ResponseWriter, r *http.Request) {
	in, err := decodeSelfUpdateInput(r)
	if err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 45*time.Second)
	defer cancel()
	info := s.docker.SelfUpdateInfo(ctx)
	if !info.Available {
		fail(w, http.StatusConflict, info.Reason)
		return
	}
	check, err := s.docker.CheckSelfUpdate(ctx, in.Image, in.RegistryUsername, in.RegistryPassword, s.updates.RegistrySettings())
	if err != nil {
		fail(w, http.StatusBadGateway, "检查更新失败："+err.Error())
		return
	}
	if !check.UpdateAvailable {
		fail(w, http.StatusConflict, "目标镜像与当前运行镜像相同，无需更新")
		return
	}
	if in.ExpectedContainerID != "" && in.ExpectedContainerID != check.ContainerID ||
		in.ExpectedCurrentImageID != "" && in.ExpectedCurrentImageID != check.CurrentImageID ||
		in.ExpectedRemoteImageID != "" && in.ExpectedRemoteImageID != check.RemoteImageID {
		fail(w, http.StatusConflict, "运行容器或远端镜像已变化，请重新检查更新")
		return
	}
	unlockCleanup, ok := s.lockResource("cleanup", "")
	if !ok {
		fail(w, http.StatusConflict, "清理或自身更新正在执行，请等待完成后更新")
		return
	}
	id, err := s.startOp(r.Context(), "compose_self_update", info.ContainerName, func(ctx context.Context, emit func(string)) error {
		defer unlockCleanup()
		emit("已核验目标镜像存在更新，正在拉取已检查的固定摘要；仅更新自身，保留原挂载和持久数据")
		if err := s.docker.StartSelfUpdate(ctx, check.PullRef, in.RegistryUsername, in.RegistryPassword, &check, emit); err != nil {
			return err
		}
		emit("更新助手已接手；此回执不等于新版本已上线，请等待健康与实际镜像核验")
		return nil
	})
	if err != nil {
		unlockCleanup()
		fail(w, http.StatusConflict, err.Error())
		return
	}
	s.db.Audit(r.Context(), s.auth.User(r), "system.update", in.Image, "started")
	writeJSON(w, http.StatusAccepted, map[string]any{"run_id": id, "restarting": true})
}
