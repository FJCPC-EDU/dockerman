package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"strings"
	"time"

	"dockerman/internal/engine"
)

// 面板自身容器,禁止启停/删除/exec,避免把面板弄挂。
func (s *Server) 是自身容器(id string) bool {
	hostname, _ := os.Hostname()
	hostname = strings.TrimSpace(hostname)
	if hostname == "" || len(id) < 12 {
		return false
	}
	return strings.HasPrefix(id, hostname) || strings.HasPrefix(hostname, id[:min(12, len(id))])
}

type 重建步骤 struct {
	Step    string `json:"step"`
	OK      bool   `json:"ok"`
	Message string `json:"message"`
}

// recreateContainer 用旧配置重建容器(可选先拉最新镜像),用于「更新」。
// 任何一步失败都会回滚,保证旧容器还在。
func (s *Server) recreateContainer(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if s.是自身容器(id) {
		writeError(w, http.StatusBadRequest, "不能重建面板自身容器")
		return
	}
	要拉取 := r.URL.Query().Get("pull") != "false"

	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Minute)
	defer cancel()

	步骤 := []重建步骤{}
	记录 := func(step string, ok bool, msg string) {
		步骤 = append(步骤, 重建步骤{Step: step, OK: ok, Message: msg})
	}

	inspect, err := s.engine().InspectContainer(ctx, id)
	if err != nil {
		engineError(w, err)
		return
	}
	var 旧 struct {
		Name   string            `json:"Name"`
		Image  string            `json:"Image"`
		State  struct{ Running bool `json:"Running"` } `json:"State"`
		Config struct{ Image string `json:"Image"` } `json:"Config"`
	}
	if err := json.Unmarshal(inspect, &旧); err != nil {
		writeError(w, http.StatusInternalServerError, "解析容器信息失败: "+err.Error())
		return
	}
	容器名 := strings.TrimPrefix(旧.Name, "/")
	镜像引用 := 旧.Config.Image
	if 镜像引用 == "" {
		镜像引用 = 旧.Image
	}
	记录("读取容器配置", true, 容器名)

	if 要拉取 {
		if err := s.engine().PullImage(ctx, 镜像引用, nil); err != nil {
			记录("拉取镜像", false, err.Error())
			writeJSON(w, http.StatusBadGateway, map[string]any{"message": "拉取镜像失败,容器未改动", "steps": 步骤})
			return
		}
		记录("拉取镜像", true, 镜像引用)
	}

	if 旧.State.Running {
		if err := s.engine().ContainerAction(ctx, id, "stop"); err != nil {
			记录("停止旧容器", false, err.Error())
			writeJSON(w, http.StatusBadGateway, map[string]any{"message": "停止旧容器失败,未做改动", "steps": 步骤})
			return
		}
		记录("停止旧容器", true, "")
	}

	临时名 := fmt.Sprintf("%s-old-%d", 容器名, time.Now().Unix())
	if err := s.engine().RenameContainer(ctx, id, 临时名); err != nil {
		记录("重命名旧容器", false, err.Error())
		if 旧.State.Running {
			_ = s.engine().ContainerAction(context.Background(), id, "start")
		}
		writeJSON(w, http.StatusBadGateway, map[string]any{"message": "准备重建失败,已恢复旧容器", "steps": 步骤})
		return
	}
	记录("重命名旧容器", true, 临时名)

	新ID, err := s.engine().CreateFromInspect(ctx, inspect, 容器名)
	if err != nil {
		记录("创建新容器", false, err.Error())
		_ = s.engine().RenameContainer(context.Background(), id, 容器名)
		if 旧.State.Running {
			_ = s.engine().ContainerAction(context.Background(), id, "start")
		}
		writeJSON(w, http.StatusBadGateway, map[string]any{"message": "创建新容器失败,已回滚到旧容器", "steps": 步骤})
		return
	}
	记录("创建新容器", true, 新ID[:min(12, len(新ID))])

	if 旧.State.Running {
		if err := s.engine().ContainerAction(ctx, 新ID, "start"); err != nil {
			记录("启动新容器", false, err.Error())
			_ = s.engine().RemoveContainer(context.Background(), 新ID, true)
			_ = s.engine().RenameContainer(context.Background(), id, 容器名)
			_ = s.engine().ContainerAction(context.Background(), id, "start")
			writeJSON(w, http.StatusBadGateway, map[string]any{"message": "启动新容器失败,已回滚到旧容器", "steps": 步骤})
			return
		}
		记录("启动新容器", true, "")
	}

	if err := s.engine().RemoveContainer(ctx, id, true); err != nil {
		记录("清理旧容器", false, "新容器已运行,旧容器保留: "+err.Error())
	} else {
		记录("清理旧容器", true, "")
	}

	writeJSON(w, http.StatusOK, map[string]any{"message": "容器已更新", "id": 新ID, "steps": 步骤})
}

// containerStats 返回单个容器的一次资源采样。
func (s *Server) containerStats(w http.ResponseWriter, r *http.Request) {
	cpu, mem, limit, err := s.engine().ContainerStats(r.Context(), r.PathValue("id"))
	if err != nil {
		engineError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"cpu": cpu, "mem": mem, "memLimit": limit})
}

// 保证 engine 包引用
var _ = engine.Container{}