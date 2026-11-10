package api

import (
	"context"
	"crypto/tls"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// checkMirror 探测一个 Docker 镜像加速源的可用性与延迟(只读,不拉取、不写配置)。
// 对齐原项目 registryprobe.Check:向 <url>/v2/ 发一次 HTTPS 请求。
func checkMirror(ctx context.Context, raw string) (map[string]any, string) {
	raw = strings.TrimSpace(raw)
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Host == "" || u.User != nil {
		return nil, "镜像源必须是无凭证的 HTTPS 地址"
	}
	host := strings.ToLower(u.Hostname())
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") || host == "127.0.0.1" {
		return nil, "仅允许检测公网镜像源"
	}
	if p := u.Path; p != "" && p != "/" && p != "/v2" && p != "/v2/" {
		return nil, "镜像源地址不能包含仓库路径"
	}
	探测URL := strings.TrimRight(u.String(), "/") + "/v2/"

	cli := &http.Client{
		Timeout: 10 * time.Second,
		Transport: &http.Transport{
			TLSClientConfig: &tls.Config{InsecureSkipVerify: false},
		},
	}
	ctx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, 探测URL, nil)
	if err != nil {
		return nil, err.Error()
	}
	开始 := time.Now()
	resp, err := cli.Do(req)
	延迟 := time.Since(开始).Milliseconds()
	if err != nil {
		return map[string]any{
			"url": raw, "status": "不可达", "latencyMs": 延迟, "error": err.Error(),
			"checkedAt": time.Now().Format(time.RFC3339),
		}, ""
	}
	defer resp.Body.Close()
	// registry /v2/ 返回 200 或 401(需鉴权)都算"可达"
	状态 := "可用"
	if resp.StatusCode >= 500 { 状态 = "异常" }
	return map[string]any{
		"url": raw, "status": 状态, "latencyMs": 延迟,
		"httpStatus": resp.StatusCode, "checkedAt": time.Now().Format(time.RFC3339),
	}, ""
}

// mirrorCheckHandler POST /api/images/mirrors/check
func (s *Server) mirrorCheckHandler(w http.ResponseWriter, r *http.Request) {
	var req struct {
		URL string `json:"url"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	result, msg := checkMirror(r.Context(), req.URL)
	if msg != "" {
		writeError(w, http.StatusBadRequest, msg)
		return
	}
	writeJSON(w, http.StatusOK, result)
}