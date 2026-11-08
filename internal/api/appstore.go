package api

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// 应用商店模板源。默认使用公开的 tradis_templates 仓库,可用 APPSTORE_CDN_URL 覆盖。
const 默认模板源 = "https://raw.githubusercontent.com/coracoo/tradis_templates/main"

func templateBase() string {
	if v := strings.TrimSpace(os.Getenv("APPSTORE_CDN_URL")); v != "" {
		return strings.TrimRight(v, "/")
	}
	return 默认模板源
}

// AppTemplate 是列表项。
type AppTemplate struct {
	ID          int    `json:"id"`
	SortOrder   int    `json:"sort_order"`
	Name        string `json:"name"`
	Category    string `json:"category"`
	Description string `json:"description"`
	Version     string `json:"version"`
	Logo        string `json:"logo"`
	Website     string `json:"website"`
	File        string `json:"file"`
}

type appIndex struct {
	Note      string        `json:"note"`
	Generated string        `json:"generated_at"`
	Templates []AppTemplate `json:"templates"`
}

// 模板列表缓存:避免每次翻页都打远端。
var 模板缓存 = struct {
	sync.RWMutex
	at   time.Time
	data appIndex
}{}

func 读缓存() (appIndex, bool) {
	模板缓存.RLock()
	defer 模板缓存.RUnlock()
	if 模板缓存.data.Templates == nil || time.Since(模板缓存.at) > 5*time.Minute {
		return appIndex{}, false
	}
	return 模板缓存.data, true
}

func 写缓存(d appIndex) {
	模板缓存.Lock()
	defer 模板缓存.Unlock()
	模板缓存.data, 模板缓存.at = d, time.Now()
}

func 取模板索引() (appIndex, error) {
	if d, ok := 读缓存(); ok {
		return d, nil
	}
	url := templateBase() + "/index.json"
	cli := &http.Client{Timeout: 20 * time.Second}
	resp, err := cli.Get(url)
	if err != nil {
		return appIndex{}, fmt.Errorf("获取模板索引失败: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return appIndex{}, fmt.Errorf("模板源返回 %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return appIndex{}, err
	}
	var d appIndex
	if err := json.Unmarshal(body, &d); err != nil {
		return appIndex{}, fmt.Errorf("解析模板索引失败: %w", err)
	}
	写缓存(d)
	return d, nil
}

// listAppStoreApps 返回模板列表。
func (s *Server) listAppStoreApps(w http.ResponseWriter, _ *http.Request) {
	d, err := 取模板索引()
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"source":    templateBase(),
		"note":      d.Note,
		"generated": d.Generated,
		"apps":      d.Templates,
	})
}

// getAppStoreApp 返回单个模板详情(含 compose / dotenv 原文)。
func (s *Server) getAppStoreApp(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	d, err := 取模板索引()
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	var 目标 *AppTemplate
	for i := range d.Templates {
		if fmt.Sprint(d.Templates[i].ID) == id || d.Templates[i].Name == id {
			目标 = &d.Templates[i]
			break
		}
	}
	if 目标 == nil {
		writeError(w, http.StatusNotFound, "模板不存在")
		return
	}
	file := 目标.File
	if file == "" {
		file = fmt.Sprintf("templates/%s.json", 目标.Name)
	}
	cli := &http.Client{Timeout: 20 * time.Second}
	resp, err := cli.Get(templateBase() + "/" + strings.TrimPrefix(file, "/"))
	if err != nil {
		writeError(w, http.StatusBadGateway, "获取模板详情失败: "+err.Error())
		return
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		writeError(w, http.StatusBadGateway, fmt.Sprintf("模板详情返回 %d", resp.StatusCode))
		return
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}