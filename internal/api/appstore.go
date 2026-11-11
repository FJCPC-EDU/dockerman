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

func 清缓存() {
	模板缓存.Lock()
	defer 模板缓存.Unlock()
	模板缓存.data, 模板缓存.at, 模板缓存.base = appIndex{}, time.Time{}, ""
}

// 源健康状态:把缓存/上次成功源/候选源列表如实上报,供前端显示真实连接状态。
func (s *Server) appStoreSourceStatus(w http.ResponseWriter, _ *http.Request) {
	缓存数据, 缓存源, 缓存有效 := 读缓存()
	模板缓存.RLock()
	缓存时间 := 模板缓存.at
	模板缓存.RUnlock()
	源状态.RLock()
	上次成功 := 源状态.ok
	源状态.RUnlock()
	候选 := 候选源()
	已配置 := strings.TrimSpace(os.Getenv("APPSTORE_CDN_URL")) != ""

	状态 := "未连接"
	摘要 := "尚未成功拉取模板源"
	if 缓存有效 {
		状态 = "已连接"
		摘要 = "模板源已连接"
	} else if 上次成功 != "" {
		状态 = "缓存过期"
		摘要 = "缓存已过期,等待重新拉取"
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"connected": 缓存有效,
		"status": 状态,
		"summary": 摘要,
		"source": 缓存源,
		"lastSuccess": 上次成功,
		"cachedAt": func() string {
			if 缓存时间.IsZero() { return "" }
			return 缓存时间.Format(time.RFC3339)
		}(),
		"cacheAgeSec": func() int64 {
			if 缓存时间.IsZero() { return -1 }
			return int64(time.Since(缓存时间).Seconds())
		}(),
		"appCount": len(缓存数据.Templates),
		"candidateCount": len(候选),
		"customConfigured": 已配置,
		"cdnUrl": os.Getenv("APPSTORE_CDN_URL"),
	})
}

// 重测:清缓存并立即重新拉取索引,返回是否成功(让「刷新」按钮有真实反馈)。
func (s *Server) appStoreSourceRetest(w http.ResponseWriter, _ *http.Request) {
	清缓存()
	源状态.Lock()
	源状态.ok = ""
	源状态.Unlock()
	d, base, err := 取模板索引()
	if err != nil {
		writeError(w, http.StatusBadGateway, "模板源重测失败: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true, "message": "模板源重测成功", "source": base, "appCount": len(d.Templates),
	})
}

// 拉取路径:所有候选源并行竞速,取第一个成功者。
// 串行逐个尝试在部分源超时时会把总耗时拖到几十秒,这里直接并发,最快者胜出。
func 取远端(path string) ([]byte, string, error) {
	源列表 := 候选源()
	type 结果 struct {
		body []byte
		base string
		err  error
	}
	ch := make(chan 结果, len(源列表))
	for _, base := range 源列表 {
		go func(base string) {
			cli := &http.Client{Timeout: 12 * time.Second}
			resp, err := cli.Get(base + "/" + strings.TrimPrefix(path, "/"))
			if err != nil {
				ch <- 结果{err: err, base: base}
				return
			}
			defer resp.Body.Close()
			body, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
			if err != nil {
				ch <- 结果{err: err, base: base}
				return
			}
			if resp.StatusCode != http.StatusOK {
				ch <- 结果{err: fmt.Errorf("%s 返回 %d", base, resp.StatusCode), base: base}
				return
			}
			ch <- 结果{body: body, base: base}
		}(base)
	}
	var 最后错误 error
	for i := 0; i < len(源列表); i++ {
		r := <-ch
		if r.err == nil {
			记录成功源(r.base)
			return r.body, r.base, nil
		}
		最后错误 = r.err
	}
	if 最后错误 == nil {
		最后错误 = fmt.Errorf("没有可用的模板源")
	}
	return nil, "", fmt.Errorf("模板源不可达(已尝试 %d 个源): %w", len(源列表), 最后错误)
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