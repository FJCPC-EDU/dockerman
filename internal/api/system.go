package api

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"
)

// Build identity is injected by Dockerfile, and survives a mutable latest tag.
var Version = "0.8.27"
var Commit = "unknown"

func (s *Server) handleSystem(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	writeJSON(w, http.StatusOK, map[string]any{
		"version": Version, "commit": Commit,
		"self_update": s.docker.SelfUpdateInfo(ctx),
	})
}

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
		return in, errors.New("璇峰～鍐欐湁鏁堢殑 DockerMan 闀滃儚寮曠敤锛涘嚟鎹暱搴﹁秴鍑洪檺鍒?)
	}
	if (in.RegistryUsername == "") != (in.RegistryPassword == "") {
		return in, errors.New("闀滃儚浠撳簱鐢ㄦ埛鍚嶅拰瀵嗙爜椤诲悓鏃跺～鍐?)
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
		fail(w, http.StatusBadGateway, "妫€鏌ユ洿鏂板け璐ワ細"+err.Error())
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
		fail(w, http.StatusBadGateway, "妫€鏌ユ洿鏂板け璐ワ細"+err.Error())
		return
	}
	if !check.UpdateAvailable {
		fail(w, http.StatusConflict, "鐩爣闀滃儚涓庡綋鍓嶈繍琛岄暅鍍忕浉鍚岋紝鏃犻渶鏇存柊")
		return
	}
	if in.ExpectedContainerID != "" && in.ExpectedContainerID != check.ContainerID ||
		in.ExpectedCurrentImageID != "" && in.ExpectedCurrentImageID != check.CurrentImageID ||
		in.ExpectedRemoteImageID != "" && in.ExpectedRemoteImageID != check.RemoteImageID {
		fail(w, http.StatusConflict, "杩愯瀹瑰櫒鎴栬繙绔暅鍍忓凡鍙樺寲锛岃閲嶆柊妫€鏌ユ洿鏂?)
		return
	}
	unlockCleanup, ok := s.lockResource("cleanup", "")
	if !ok {
		fail(w, http.StatusConflict, "娓呯悊鎴栬嚜韬洿鏂版鍦ㄦ墽琛岋紝璇风瓑寰呭畬鎴愬悗鏇存柊")
		return
	}
	id, err := s.startOp(r.Context(), "compose_self_update", info.ContainerName, func(ctx context.Context, emit func(string)) error {
		defer unlockCleanup()
		emit("宸叉牳楠岀洰鏍囬暅鍍忓瓨鍦ㄦ洿鏂帮紝姝ｅ湪鎷夊彇宸叉鏌ョ殑鍥哄畾鎽樿锛涗粎鏇存柊鑷韩锛屼繚鐣欏師鎸傝浇鍜屾寔涔呮暟鎹?)
		if err := s.docker.StartSelfUpdate(ctx, check.PullRef, in.RegistryUsername, in.RegistryPassword, &check, emit); err != nil {
			return err
		}
		emit("鏇存柊鍔╂墜宸叉帴鎵嬶紱姝ゅ洖鎵т笉绛変簬鏂扮増鏈凡涓婄嚎锛岃绛夊緟鍋ュ悍涓庡疄闄呴暅鍍忔牳楠?)
		return nil
	})
	if err != nil {
		unlockCleanup()
		fail(w, http.StatusConfllict, err.Error())
		return
	}
	s.db.Audit(r.Context(), s.auth.User(r), "system.update", in.Image, "started")
	writeJSON(w, http.StatusAccepted, map[string]any{"run_id": id, "restarting": true})
}
