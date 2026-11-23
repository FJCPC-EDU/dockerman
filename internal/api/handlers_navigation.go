package api

import (
	"errors"
	"net/http"
	"strings"
)

const navigationSettingKey = "navigation.config"

type navigationOverride struct {
	Path     string `json:"path"`
	Title    string `json:"title"`
	Icon     string `json:"icon"`
	HostPort int    `json:"host_port"`
}

type navigationEntry struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	URL   string `json:"url"`
	Icon  string `json:"icon"`
}

type navigationConfig struct {
	Overrides map[string]navigationOverride `json:"overrides"`
	Custom    []navigationEntry             `json:"custom"`
}

func (s *Server) handleNavigation(w http.ResponseWriter, r *http.Request) {
	cfg := navigationConfig{Overrides: map[string]navigationOverride{}, Custom: []navigationEntry{}}
	if err := s.db.GetJSON(r.Context(), navigationSettingKey, &cfg); err != nil {
		fail(w, http.StatusInternalServerError, "读取导航配置失败："+err.Error())
		return
	}
	if cfg.Overrides == nil {
		cfg.Overrides = map[string]navigationOverride{}
	}
	if cfg.Custom == nil {
		cfg.Custom = []navigationEntry{}
	}
	writeJSON(w, http.StatusOK, cfg)
}

func (s *Server) handleNavigationPut(w http.ResponseWriter, r *http.Request) {
	var cfg navigationConfig
	if err := decode(r, &cfg); err != nil {
		fail(w, http.StatusBadRequest, "导航配置格式错误："+err.Error())
		return
	}
	if err := validateNavigation(&cfg); err != nil {
		fail(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.db.SetJSON(r.Context(), navigationSettingKey, cfg); err != nil {
		fail(w, http.StatusInternalServerError, "保存导航配置失败："+err.Error())
		return
	}
	s.db.Audit(r.Context(), s.auth.User(r), "navigation.update", "navigation", "success")
	writeJSON(w, http.StatusOK, cfg)
}

func validateNavigation(cfg *navigationConfig) error {
	if len(cfg.Overrides) > 500 {
		return errors.New("导航覆盖项过多（最多 500 个）")
	}
	if len(cfg.Custom) > 200 {
		return errors.New("自定义导航过多（最多 200 个）")
	}
	if cfg.Overrides == nil {
		cfg.Overrides = map[string]navigationOverride{}
	}
	for key, item := range cfg.Overrides {
		if strings.TrimSpace(key) == "" || len(key) > 128 {
			return errors.New("导航覆盖项名称无效")
		}
		if len(item.Path) > 512 || len(item.Title) > 128 || len(item.Icon) > 1024 {
			return errors.New("导航覆盖项内容过长")
		}
		if item.HostPort < 0 || item.HostPort > 65535 {
			return errors.New("导航默认端口无效（应为 1-65535，0 表示自动）")
		}
		if item.Icon != "" && !strings.HasPrefix(strings.ToLower(item.Icon), "http://") && !strings.HasPrefix(strings.ToLower(item.Icon), "https://") {
			return errors.New("导航图标地址必须以 http:// 或 https:// 开头")
		}
		if item.Path != "" && !strings.HasPrefix(item.Path, "/") {
			item.Path = "/" + item.Path
			cfg.Overrides[key] = item
		}
	}
	seen := map[string]bool{}
	for i := range cfg.Custom {
		item := &cfg.Custom[i]
		item.ID = strings.TrimSpace(item.ID)
		item.Title = strings.TrimSpace(item.Title)
		item.URL = strings.TrimSpace(item.URL)
		item.Icon = strings.TrimSpace(item.Icon)
		if item.ID == "" || len(item.ID) > 64 || seen[item.ID] {
			return errors.New("自定义导航 ID 无效或重复")
		}
		seen[item.ID] = true
		if item.Title == "" || len(item.Title) > 128 {
			return errors.New("自定义导航名称不能为空且最多 128 字")
		}
		if !strings.HasPrefix(strings.ToLower(item.URL), "http://") && !strings.HasPrefix(strings.ToLower(item.URL), "https://") {
			return errors.New("自定义导航地址必须以 http:// 或 https:// 开头")
		}
		if len(item.URL) > 2048 || len(item.Icon) > 1024 {
			return errors.New("自定义导航内容过长")
		}
		if item.Icon != "" && !strings.HasPrefix(strings.ToLower(item.Icon), "http://") && !strings.HasPrefix(strings.ToLower(item.Icon), "https://") {
			return errors.New("自定义导航图标地址必须以 http:// 或 https:// 开头")
		}
	}
	if cfg.Custom == nil {
		cfg.Custom = []navigationEntry{}
	}
	return nil
}
