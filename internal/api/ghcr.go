package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
)

// GHCRAcceleration 是 GHCR 镜像加速配置(对齐原项目 settings.GHCRAcceleration)。
type GHCRAcceleration struct {
	Enabled bool   `json:"enabled"`
	Mirror  string `json:"mirror"`
}

func 规范化GHCR(c GHCRAcceleration) (GHCRAcceleration, error) {
	c.Mirror = strings.TrimSpace(c.Mirror)
	if c.Mirror == "" {
		if c.Enabled { return GHCRAcceleration{}, errors.New("启用 GHCR 加速时必须填写加速源地址") }
		return c, nil
	}
	if len(c.Mirror) > 512 { return GHCRAcceleration{}, errors.New("GHCR 加速地址过长") }
	u, err := url.Parse(c.Mirror)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" {
		return GHCRAcceleration{}, errors.New("GHCR 加速地址必须是无凭证的 HTTPS 地址")
	}
	if p := u.Path; p != "" && p != "/" {
		return GHCRAcceleration{}, errors.New("GHCR 加速地址不能包含仓库路径")
	}
	if strings.EqualFold(u.Hostname(), "ghcr.io") {
		return GHCRAcceleration{}, errors.New("请选择 GHCR 加速源;使用官方源请关闭加速")
	}
	c.Mirror = "https://" + u.Host
	return c, nil
}

func 读GHCR(s *Server) GHCRAcceleration {
	v, _ := s.Store.GetKV("images.ghcrAcceleration")
	c := GHCRAcceleration{}
	if v != "" { _ = json.Unmarshal([]byte(v), &c) }
	return c
}

// ghcrResolve 把 ghcr.io/... 改写为加速源;未启用或非 ghcr.io 镜像原样返回。
func ghcrResolve(c GHCRAcceleration, image string) string {
	if !c.Enabled || c.Mirror == "" || !strings.HasPrefix(image, "ghcr.io/") {
		return image
	}
	return strings.TrimPrefix(c.Mirror, "https://") + strings.TrimPrefix(image, "ghcr.io")
}

// getGHCR 返回配置与一个改写预览(便于前端展示与自测)。
func (s *Server) getGHCR(w http.ResponseWriter, _ *http.Request) {
	c := 读GHCR(s)
	示例 := "ghcr.io/owner/app:latest"
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": c.Enabled, "mirror": c.Mirror,
		"resolvePreview": map[string]string{"before": 示例, "after": ghcrResolve(c, 示例)},
	})
}

// putGHCR 保存并校验配置。
func (s *Server) putGHCR(w http.ResponseWriter, r *http.Request) {
	var req GHCRAcceleration
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	c, err := 规范化GHCR(req)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	b, _ := json.Marshal(c)
	if err := s.Store.SetKV("images.ghcrAcceleration", string(b)); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"message": "GHCR 加速设置已保存", "enabled": c.Enabled, "mirror": c.Mirror})
}

// 拆分镜像引用为 repo 与 tag(用于加速拉取后打回原始标签)。
func 拆分镜像引用(ref string) (string, string) {
	// 先按最后一个冒号判断是 tag 还是端口(registry:port/...)
	lastSlash := strings.LastIndex(ref, "/")
	lastColon := strings.LastIndex(ref, ":")
	if lastColon > lastSlash {
		return ref[:lastColon], ref[lastColon+1:]
	}
	if i := strings.Index(ref, "@"); i >= 0 {
		return ref[:i], "latest"
	}
	return ref, "latest"
}