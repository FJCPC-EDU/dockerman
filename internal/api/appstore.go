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

// 应用商店模板源。默认是公开的模板仓库;国内网络常被墙,所以内置多个镜像源按序回退。
// 可用 APPSTORE_CDN_URL 指定单一源(设置后只用它)。
const 模板仓库路径 = "coracoo/tradis_templates"

var 默认源列表 = []string{
	"https://raw.githubusercontent.com/" + 模板仓库路径 + "/main",
	"https://cdn.jsdelivr.net/gh/" + 模板仓库路径 + "@main",
	"https://gh-proxy.com/https://raw.githubusercontent.com/" + 模板仓库路径 + "/main",
	"https://ghfast.top/https://raw.githubusercontent.com/" + 模板仓库路径 + "/main",
}

// 记录上次成功的源,避免每次请求都从头试。
var 源状态 = struct {
	sync.RWMutex
	ok string
}{}

func 候选源() []string {
	if v := strings.TrimSpace(os.Getenv("APPSTORE_CDN_URL")); v != "" {
		return []string{strings.TrimRight(v, "/")}
	}
	源状态.RLock()
	已选 := 源状态.ok
	源状态.RUnlock()
	if 已选 != "" {
		return append([]string{已选}, 其余源(已选)...)
	}
	return 默认源列表
}

func 其余源(跳过 string) []string {
	out := make([]string, 0, len(默认源列表))
	for _, s := range 默认源列表 {
		if s != 跳过 {
			out = append(out, s)
		}
	}
	return out
}

func 记录成功源(s string) {
	源状态.Lock()
	源状态.ok = s
	源状态.Unlock()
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

var 模板缓存 = struct {
	sync.RWMutex
	at   time.Time
	data appIndex
	base string
}{}

func 读缓存() (appIndex, string, bool) {
	模板缓存.RLock()
	defer 模板缓存.RUnlock()
	if 模板缓存.data.Templates == nil || time.Since(模板缓存.at) > 5*time.Minute {
		return appIndex{}, "", false
	}
	return 模板缓存.data, 模板缓存.base, true
}

func 写缓存(d appIndex, base string) {
	模板缓存.Lock()
	defer 模板缓存.Unlock()
	模板缓存.data, 模板缓存.at, 模板缓存.base = d, time.Now(), base
}

// 拉取路径,失败时换下一个源。
func 取远端(path string) ([]byte, string, error) {
	var 最后错误 error
	for _, base := range 候选源() {
		cli := &http.Client{Timeout: 8 * time.Second}
		resp, err := cli.Get(base + "/" + strings.TrimPrefix(path, "/"))
		if err != nil {
			最后错误 = err
			continue
		}
		body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
		resp.Body.Close()
		if err != nil {
			最后错误 = err
			continue
		}
		if resp.StatusCode != http.StatusOK {
			最后错误 = fmt.Errorf("%s 返回 %d", base, resp.StatusCode)
			continue
		}
		记录成功源(base)
		return body, base, nil
	}
	if 最后错误 == nil {
		最后错误 = fmt.Errorf("没有可用的模板源")
	}
	return nil, "", fmt.Errorf("模板源不可达(已尝试 %d 个源): %w", len(候选源()), 最后错误)
}

func 取模板索引() (appIndex, string, error) {
	if d, base, ok := 读缓存(); ok {
		return d, base, nil
	}
	body, base, err := 取远端("/index.json")
	if err != nil {
		return appIndex{}, "", err
	}
	var d appIndex
	if err := json.Unmarshal(body, &d); err != nil {
		return appIndex{}, "", fmt.Errorf("解析模板索引失败: %w", err)
	}
	写缓存(d, base)
	return d, base, nil
}

// listAppStoreApps 返回模板列表。
func (s *Server) listAppStoreApps(w http.ResponseWriter, _ *http.Request) {
	d, base, err := 取模板索引()
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"source":    base,
		"note":      d.Note,
		"generated": d.Generated,
		"apps":      d.Templates,
	})
}

// getAppStoreApp 返回单个模板详情(含 compose / dotenv 原文)。
func (s *Server) getAppStoreApp(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	d, _, err := 取模板索引()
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
	body, _, err := 取远端("/" + strings.TrimPrefix(file, "/"))
	if err != nil {
		writeError(w, http.StatusBadGateway, "获取模板详情失败: "+err.Error())
		return
	}
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(body)
}