package api

import (
	"errors"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"

	"dockerman/internal/engine"
	"dockerman/internal/store"
)

// listNavigation 合并手动条目与从运行中容器自动发现的入口。
func (s *Server) listNavigation(w http.ResponseWriter, r *http.Request) {
	items := s.Store.Nav()
	自动 := s.autoNavFromContainers(r)
	out := make([]store.NavItem, 0, len(items)+len(自动))
	out = append(out, items...)
	out = append(out, 自动...)
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Category != out[j].Category {
			return out[i].Category < out[j].Category
		}
		return out[i].Title < out[j].Title
	})
	writeJSON(w, http.StatusOK, out)
}

// autoNavFromContainers 把发布了端口的运行中容器转成导航入口。
func (s *Server) autoNavFromContainers(r *http.Request) []store.NavItem {
	containers, err := s.engine().ListContainers(r.Context(), false)
	if err != nil {
		return nil
	}
	主机 := r.Host
	if h, _, ok := strings.Cut(主机, ":"); ok {
		主机 = h
	}
	out := []store.NavItem{}
	for _, c := range containers {
		if len(c.Ports) == 0 {
			continue
		}
		var 端口 int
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
		out = append(out, store.NavItem{
			ID:        0,
			Title:     名称,
			LanURL:    "http://" + 主机 + ":" + strconv.Itoa(端口),
			Category:  "未分类",
			Auto:      true,
			Container: 名称,
			Port:      strconv.Itoa(端口),
		})
	}
	return out
}

// listNavigationCategories 返回出现过的分类。
func (s *Server) listNavigationCategories(w http.ResponseWriter, _ *http.Request) {
	seen := map[string]bool{"未分类": true}
	for _, it := range s.Store.Nav() {
		if c := strings.TrimSpace(it.Category); c != "" {
			seen[c] = true
		}
	}
	out := make([]string, 0, len(seen))
	for c := range seen {
		out = append(out, c)
	}
	sort.Strings(out)
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) createNavigation(w http.ResponseWriter, r *http.Request) {
	var req store.NavItem
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(req.Title) == "" {
		writeError(w, http.StatusBadRequest, "应用名称不能为空")
		return
	}
	if strings.TrimSpace(req.LanURL) == "" && strings.TrimSpace(req.URL) == "" && strings.TrimSpace(req.WanURL) == "" {
		writeError(w, http.StatusBadRequest, "至少填一个访问地址")
		return
	}
	if req.Category == "" {
		req.Category = "未分类"
	}
	it, err := s.Store.CreateNav(req)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, it)
}

func (s *Server) updateNavigation(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "无效的条目 ID")
		return
	}
	var req store.NavItem
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(req.Title) == "" {
		writeError(w, http.StatusBadRequest, "应用名称不能为空")
		return
	}
	it, err := s.Store.UpdateNav(id, req)
	if errors.Is(err, os.ErrNotExist) {
		writeError(w, http.StatusNotFound, "条目不存在")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, it)
}

func (s *Server) deleteNavigation(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeError(w, http.StatusBadRequest, "无效的条目 ID")
		return
	}
	if err := s.Store.DeleteNav(id); err != nil {
		if errors.Is(err, os.ErrNotExist) {
			writeError(w, http.StatusNotFound, "条目不存在")
			return
		}
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "条目已删除"})
}

// 保证 engine 包被引用(自动发现里用到 Container.Ports)
var _ = engine.Container{}