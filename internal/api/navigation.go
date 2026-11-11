package api

import (
	"net/http"
	"sort"
	"strconv"
	"strings"

	"dockerman/internal/store"
)

// NavItem 是导航页的一个入口。自动来自运行中容器的端口,可被用户覆盖标题/地址/分类。
type NavItem struct {
	Container  string `json:"container"`
	Title      string `json:"title"`
	LanURL     string `json:"lanUrl"`
	WanURL     string `json:"wanUrl"`
	Category   string `json:"category"`
	Auto       bool   `json:"auto"`
	Port       string `json:"port,omitempty"`
	Overridden bool   `json:"overridden"`
	Hidden     bool   `json:"hidden"`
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
	显示隐藏 := r.URL.Query().Get("includeHidden") == "1"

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
			if ov.Category != "" {
				项.Category = ov.Category
			}
			项.Hidden = ov.Hidden
			已用[名称] = true
		}
		if 项.Hidden && !显示隐藏 {
			continue
		}
		out = append(out, 项)
	}
	// 容器已不存在但仍有覆盖项时,单独列出来(隐藏的也保留配置)
	for 名称, ov := range 覆盖 {
		if 已用[名称] || ov.Hidden {
			continue
		}
		分类 := ov.Category
		if 分类 == "" {
			分类 = "未分类"
		}
		out = append(out, NavItem{
			Container: 名称, Title: 首非空(ov.Title, 名称),
			LanURL: ov.LanURL, WanURL: ov.WanURL,
			Category: 分类, Auto: false, Overridden: true,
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
	for _, x := range 候选 {
		if strings.TrimSpace(x) != "" {
			return x
		}
	}
	return ""
}

// updateNavigation 保存某个容器入口的覆盖项。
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

// listNavigationCategories 返回出现过的分类(含用户自定义分类)。
func (s *Server) listNavigationCategories(w http.ResponseWriter, _ *http.Request) {
	seen := map[string]bool{"未分类": true}
	for _, ov := range s.Store.NavOverrides() {
		if c := strings.TrimSpace(ov.Category); c != "" {
			seen[c] = true
		}
	}
	// 分类重命名/删除记录也在 KV 里
	if kv, ok := s.Store.GetKV("nav.categories"); ok && kv != "" {
		for _, c := range strings.Split(kv, ",") {
			if c = strings.TrimSpace(c); c != "" {
				seen[c] = true
			}
		}
	}
	out := make([]string, 0, len(seen))
	for c := range seen {
		out = append(out, c)
	}
	sort.Strings(out)
	writeJSON(w, http.StatusOK, out)
}

// rebuildNavigation 重建自动导航:清理「容器已不存在但覆盖项还在」的孤儿配置。
// 对齐原项目 POST /system/navigation/rebuild。
func (s *Server) rebuildNavigation(w http.ResponseWriter, r *http.Request) {
	containers, err := s.engine().ListContainers(r.Context(), true)
	if err != nil { engineError(w, err); return }
	存在 := map[string]bool{}
	for _, c := range containers { 存在[c.Name()] = true }
	孤儿 := []string{}
	for k := range s.Store.NavOverrides() {
		if !存在[k] { 孤儿 = append(孤儿, k) }
	}
	删除数, err := s.Store.DeleteNavOverrides(孤儿)
	if err != nil { writeError(w, http.StatusInternalServerError, err.Error()); return }
	writeJSON(w, http.StatusOK, map[string]any{
		"message": "导航重建完成",
		"removed": 删除数,
		"orphans": 孤儿,
		"kept":    len(存在),
	})
}

// setNavigationCategories 保存自定义分类列表(逗号分隔)。
func (s *Server) setNavigationCategories(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Categories []string `json:"categories"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	有效 := []string{}
	for _, c := range req.Categories {
		if c = strings.TrimSpace(c); c != "" && c != "未分类" {
			有效 = append(有效, c)
		}
	}
	if err := s.Store.SetKV("nav.categories", strings.Join(有效, ",")); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"message": "分类已保存", "categories": 有效})
}