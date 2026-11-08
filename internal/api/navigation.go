package api

import (
	"net/http"
	"sort"
	"strconv"
	"strings"

	"dockerman/internal/store"
)

// NavItem 是导航页的一个入口。自动来自运行中容器的端口,可被用户覆盖标题/地址。
type NavItem struct {
	Container string `json:"container"`
	Title     string `json:"title"`
	LanURL    string `json:"lanUrl"`
	WanURL    string `json:"wanUrl"`
	Category  string `json:"category"`
	Auto      bool   `json:"auto"`
	Port      string `json:"port,omitempty"`
	Overridden bool  `json:"overridden"`
}

// listNavigation 由运行中容器的端口推导导航条目,并套用用户覆盖项。
func (s *Server) listNavigation(w http.ResponseWriter, r *http.Request) {
	containers, err := s.engine().ListContainers(r.Context(), true)
	if err != nil {
		engineError(w, err)
		return
	}
	主机 := r.Host
	if h, _, ok := strings.Cut(主机, ":"); ok {
		主机 = h
	}
	覆盖 := s.Store.NavOverrides()

	out := []NavItem{}
	已用 := map[string]bool{}
	for _, c := range containers {
		if c.State != "running" || len(c.Ports) == 0 {
			continue
		}
		端口 := 0
		for _, p := range c.Ports {
			if p.PublicPort > 0 {
				端口 = p.PublicPort
				break
			}
		}
		if 端口 == 0 {
			continue
		}
		名称 := c.Name()
		项 := NavItem{
			Container: 名称,
			Title:     名称,
			LanURL:    "http://" + 主机 + ":" + strconv.Itoa(端口),
			Category:  "未分类",
			Auto:      true,
			Port:      strconv.Itoa(端口),
		}
		if ov, ok := 覆盖[名称]; ok {
			项.Overridden = true
			if ov.Title != "" {
				项.Title = ov.Title
			}
			if ov.LanURL != "" {
				项.LanURL = ov.LanURL
			}
			if ov.WanURL != "" {
				项.WanURL = ov.WanURL
			}
			已用[名称] = true
		}
		out = append(out, 项)
	}
	// 容器已不存在但仍有覆盖项时,单独列出来,避免用户配置凭空消失
	for 名称, ov := range 覆盖 {
		if 已用[名称] {
			continue
		}
		out = append(out, NavItem{
			Container: 名称, Title: 首非空(ov.Title, 名称),
			LanURL: ov.LanURL, WanURL: ov.WanURL,
			Category: "未分类", Auto: false, Overridden: true,
		})
	}

	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Category != out[j].Category {
			return out[i].Category < out[j].Category
		}
		return out[i].Title < out[j].Title
	})
	writeJSON(w, http.StatusOK, out)
}

func 首非空(候选 ...string) string {
	for _, s := range 候选 {
		if strings.TrimSpace(s) != "" {
			return s
		}
	}
	return ""
}

// updateNavigation 保存某个容器入口的覆盖项(标题 / 内网地址 / 外网地址)。
func (s *Server) updateNavigation(w http.ResponseWriter, r *http.Request) {
	容器 := strings.TrimSpace(r.PathValue("container"))
	if 容器 == "" {
		writeError(w, http.StatusBadRequest, "缺少容器标识")
		return
	}
	var req store.NavOverride
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.Store.SetNavOverride(容器, req); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "已保存"})
}

// resetNavigation 清除覆盖项,回到自动推导的地址。
func (s *Server) resetNavigation(w http.ResponseWriter, r *http.Request) {
	容器 := strings.TrimSpace(r.PathValue("container"))
	if err := s.Store.DeleteNavOverride(容器); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "已恢复自动地址"})
}

// listNavigationCategories 返回出现过的分类。
func (s *Server) listNavigationCategories(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, []string{"未分类"})
}