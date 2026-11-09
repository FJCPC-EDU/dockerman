package api

import (
	"context"
	"net/http"
	"strings"

	"dockerman/internal/engine"
)

// 系统网络不允许改
func 是系统网络(name string) bool {
	switch name {
	case "bridge", "host", "none":
		return true
	}
	return false
}

// updateNetwork 编辑网络。Docker 不支持就地修改 IPAM,所以采用
// 「删除 → 用新参数重建 → 失败则回滚」的方式,与官方面板一致。
func (s *Server) updateNetwork(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var req struct {
		Subnet  string `json:"subnet"`
		Gateway string `json:"gateway"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	networks, err := s.engine().ListNetworks(r.Context())
	if err != nil {
		engineError(w, err)
		return
	}
	var 目标 *engine.Network
	for i := range networks {
		if networks[i].ID == id || networks[i].Name == id {
			目标 = &networks[i]
			break
		}
	}
	if 目标 == nil {
		writeError(w, http.StatusNotFound, "网络不存在")
		return
	}
	if 是系统网络(目标.Name) {
		writeError(w, http.StatusBadRequest, "不能修改系统网络")
		return
	}
	if len(目标.Containers) > 0 {
		writeError(w, http.StatusBadRequest, "网络仍有容器连接,请先断开再修改")
		return
	}

	旧子网, 旧网关 := 目标.Subnet(), 目标.Gateway()
	子网 := strings.TrimSpace(req.Subnet)
	if 子网 == "" {
		子网 = 旧子网
	}
	网关 := strings.TrimSpace(req.Gateway)
	if 网关 == "" && 子网 == 旧子网 {
		网关 = 旧网关
	}

	// 先删后建;建失败就用旧参数回滚
	if err := s.engine().RemoveNetwork(r.Context(), 目标.ID); err != nil {
		writeError(w, http.StatusBadGateway, "删除旧网络失败: "+err.Error())
		return
	}
	if err := s.engine().CreateNetwork(r.Context(), 目标.Name, 目标.Driver, 子网, 网关); err != nil {
		// 回滚:用原参数重建,尽量不让用户丢网络
		if rbErr := s.engine().CreateNetwork(context.Background(), 目标.Name, 目标.Driver, 旧子网, 旧网关); rbErr != nil {
			writeError(w, http.StatusInternalServerError,
				"重建失败且回滚也失败,网络「"+目标.Name+"」已丢失: "+err.Error()+" / 回滚: "+rbErr.Error())
			return
		}
		writeError(w, http.StatusBadGateway, "重建网络失败,已回滚到原配置: "+err.Error())
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"message": "网络已更新(Docker 需重建网络才能改子网)",
		"name":    目标.Name,
		"subnet":  子网,
		"gateway": 网关,
	})
}