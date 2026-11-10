package api

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

// ImageRegistry 是一条私有镜像仓库配置。
type ImageRegistry struct {
	Name        string `json:"name"`
	URL         string `json:"url"`
	Username    string `json:"username,omitempty"`
	Password    string `json:"password,omitempty"`
	PasswordSet bool   `json:"passwordSet,omitempty"`
	IsDefault   bool   `json:"isDefault"`
	UpdatedAt   string `json:"updatedAt,omitempty"`
}

func 读镜像仓库(s *Server) map[string]ImageRegistry {
	v, _ := s.Store.GetKV("image.registries")
	out := map[string]ImageRegistry{}
	if v != "" { _ = json.Unmarshal([]byte(v), &out) }
	return out
}

func 写镜像仓库(s *Server, m map[string]ImageRegistry) error {
	b, _ := json.Marshal(m)
	return s.Store.SetKV("image.registries", string(b))
}

// listImageRegistries 返回仓库列表(密码脱敏)。
func (s *Server) listImageRegistries(w http.ResponseWriter, _ *http.Request) {
	regs := 读镜像仓库(s)
	list := []ImageRegistry{}
	for url, r := range regs {
		if r.URL == "" { r.URL = url }
		r.IsDefault = strings.Contains(r.URL, "docker.io") || r.URL == "docker.io"
		if r.Password != "" { r.PasswordSet = true; r.Password = "" } else { r.PasswordSet = false }
		list = append(list, r)
	}
	writeJSON(w, http.StatusOK, map[string]any{"registries": list})
}

// updateImageRegistries 全量替换仓库配置。password 空或 "***" 保留原密码。
func (s *Server) updateImageRegistries(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Registries []ImageRegistry `json:"registries"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	旧 := 读镜像仓库(s)
	新 := map[string]ImageRegistry{}
	seen := map[string]bool{}
	for _, reg := range req.Registries {
		url := strings.TrimSpace(reg.URL)
		if url == "" { url = strings.TrimSpace(reg.Name) }
		if url == "" {
			writeError(w, http.StatusBadRequest, "仓库地址不能为空")
			return
		}
		if seen[url] {
			writeError(w, http.StatusBadRequest, "镜像仓库地址重复: "+url)
			return
		}
		seen[url] = true
		reg.URL = url
		// 保留密码:传空/占位符时沿用旧值(按 url 匹配)
		if reg.Password == "" || reg.Password == "***" {
			if o, ok := 旧[url]; ok { reg.Password = o.Password }
		}
		reg.UpdatedAt = time.Now().Format(time.RFC3339)
		新[url] = reg
	}
	if err := 写镜像仓库(s, 新); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "镜像仓库配置已更新"})
}