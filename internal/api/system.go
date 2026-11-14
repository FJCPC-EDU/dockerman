package api

import (
	"context"
	"net/http"
	"strings"
	"time"
)

// Build identity is injected by Dockerfile, and survives a mutable latest tag.
var Version = "0.3.0"
var Commit = "unknown"

func (s *Server) handleSystem(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	writeJSON(w, http.StatusOK, map[string]any{
		"version": Version, "commit": Commit,
		"self_update": s.docker.SelfUpdateInfo(ctx),
	})
}

func (s *Server) handleSystemUpdate(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Image            string `json:"image"`
		RegistryUsername string `json:"registry_username"`
		RegistryPassword string `json:"registry_password"`
	}
	if err := decode(r, &in); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	in.Image = strings.TrimSpace(in.Image)
	if in.Image == "" || len(in.Image) > 512 || len(in.RegistryUsername) > 256 || len(in.RegistryPassword) > 8192 {
		fail(w, http.StatusBadRequest, "请填写有效的 dockerman 镜像引用；凭据长度超出限制")
		return
	}
	info := s.docker.SelfUpdateInfo(r.Context())
	if !info.Available {
		fail(w, http.StatusConflict, info.Reason)
		return
	}
	unlockCleanup, ok := s.lockResource("cleanup", "")
	if !ok {
		fail(w, http.StatusConflict, "清理正在执行，请等待完成后更新")
		return
	}
	id, err := s.startOp(r.Context(), "compose_self_update", info.ContainerName, func(ctx context.Context, emit func(string)) error {
		defer unlockCleanup()
		emit("正在拉取 dockerman 镜像；仅更新自身，保留原挂载和持久数据")
		if err := s.docker.StartSelfUpdate(ctx, in.Image, in.RegistryUsername, in.RegistryPassword, emit); err != nil {
			return err
		}
		emit("更新助手已接手；此回执不等于新版本已上线，请等待健康与实际容器身份核验")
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
