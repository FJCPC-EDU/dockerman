package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// AIConnection 是一条 OpenAI 兼容的模型连接配置(密钥仅存本地数据文件)。
type AIConnection struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	BaseURL     string  `json:"baseUrl"`
	APIKey      string  `json:"apiKey,omitempty"`
	APIKeySet   bool    `json:"apiKeySet,omitempty"`
	Model       string  `json:"model"`
	Protocol    string  `json:"protocol"` // openai | anthropic
	Temperature float64 `json:"temperature"`
	MaxTokens   int     `json:"maxTokens"`
	Verified    bool    `json:"verified"`
}

type aiCatalog struct {
	DefaultID string         `json:"defaultId"`
	Items     []AIConnection `json:"items"`
}

func 读AI连接(s *Server) aiCatalog {
	v, _ := s.Store.GetKV("ai.connections")
	out := aiCatalog{Items: []AIConnection{}}
	if v != "" { _ = json.Unmarshal([]byte(v), &out) }
	if out.Items == nil { out.Items = []AIConnection{} }
	return out
}

func 写AI连接(s *Server, c aiCatalog) error {
	b, _ := json.Marshal(c)
	return s.Store.SetKV("ai.connections", string(b))
}

// listAIConnections 返回连接列表(密钥以 "***" 占位,不回传明文)。
func (s *Server) listAIConnections(w http.ResponseWriter, _ *http.Request) {
	c := 读AI连接(s)
	for i := range c.Items {
		if c.Items[i].APIKey != "" {
			c.Items[i].APIKeySet = true
			c.Items[i].APIKey = "***"
		} else {
			c.Items[i].APIKeySet = false
			c.Items[i].APIKey = ""
		}
	}
	writeJSON(w, http.StatusOK, c)
}

// saveAIConnection 新增/更新连接。apiKey 传 "***" 表示保留原值,传空表示清除。
func (s *Server) saveAIConnection(w http.ResponseWriter, r *http.Request) {
	var req AIConnection
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if strings.TrimSpace(req.Name) == "" || strings.TrimSpace(req.BaseURL) == "" {
		writeError(w, http.StatusBadRequest, "连接名称与服务地址不能为空")
		return
	}
	if req.Protocol == "" { req.Protocol = "openai" }
	c := 读AI连接(s)
	idx := -1
	for i := range c.Items {
		if c.Items[i].ID == req.ID { idx = i; break }
	}
	if req.ID == "" {
		req.ID = fmt.Sprintf("ai-%d", time.Now().UnixNano())
		c.Items = append(c.Items, AIConnection{})
		idx = len(c.Items) - 1
	}
	旧 := c.Items[idx]
	if req.APIKey == "***" { req.APIKey = 旧.APIKey }
	req.Verified = 旧.Verified && req.BaseURL == 旧.BaseURL && req.Model == 旧.Model
	c.Items[idx] = req
	if c.DefaultID == "" { c.DefaultID = req.ID }
	if err := 写AI连接(s, c); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"message": "连接已保存", "id": req.ID})
}

// deleteAIConnection 删除连接。
func (s *Server) deleteAIConnection(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	c := 读AI连接(s)
	保留 := []AIConnection{}
	for _, it := range c.Items { if it.ID != id { 保留 = append(保留, it) } }
	if len(保留) == len(c.Items) {
		writeError(w, http.StatusNotFound, "连接不存在")
		return
	}
	c.Items = 保留
	if c.DefaultID == id {
		c.DefaultID = ""
		if len(保留) > 0 { c.DefaultID = 保留[0].ID }
	}
	_ = 写AI连接(s, c)
	writeJSON(w, http.StatusOK, map[string]string{"message": "连接已删除"})
}

// setDefaultAI 设为默认连接。
func (s *Server) setDefaultAI(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	c := 读AI连接(s)
	for _, it := range c.Items {
		if it.ID == id {
			c.DefaultID = id
			_ = 写AI连接(s, c)
			writeJSON(w, http.StatusOK, map[string]string{"message": "已设为默认"})
			return
		}
	}
	writeError(w, http.StatusNotFound, "连接不存在")
}

// aiResolve 支持"草稿"(直接传配置)或"已存连接 id"两种形态,返回连接与已存 id。
func (s *Server) aiResolve(r *http.Request) (AIConnection, string, bool) {
	var probe struct {
		ID      string       `json:"id"`
		Draft   AIConnection `json:"draft"`
		BaseURL string       `json:"baseUrl"`
		APIKey  string       `json:"apiKey"`
		Model   string       `json:"model"`
	}
	if err := decodeJSON(r, &probe); err != nil {
		return AIConnection{}, "", false
	}
	if probe.Draft.BaseURL != "" { return probe.Draft, "", true }
	if probe.ID != "" {
		for _, it := range 读AI连接(s).Items {
			if it.ID == probe.ID { return it, probe.ID, true }
		}
		return AIConnection{}, "", false
	}
	return AIConnection{
		Name: "草稿", BaseURL: probe.BaseURL, APIKey: probe.APIKey, Model: probe.Model, Protocol: "openai",
	}, "", true
}

func aiHeaders(c AIConnection) map[string]string {
	h := map[string]string{"Content-Type": "application/json"}
	if c.APIKey != "" { h["Authorization"] = "Bearer " + c.APIKey }
	return h
}

// aiModels 拉取模型列表(OpenAI 兼容 GET <base>/models)。
func (s *Server) aiModels(w http.ResponseWriter, r *http.Request) {
	c, _, ok := s.aiResolve(r)
	if !ok { writeError(w, http.StatusNotFound, "连接不存在"); return }
	if !strings.HasPrefix(c.BaseURL, "http://") && !strings.HasPrefix(c.BaseURL, "https://") {
		writeError(w, http.StatusBadRequest, "服务地址必须是 http(s):// 开头")
		return
	}
	url := strings.TrimRight(c.BaseURL, "/") + "/models"
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	for k, v := range aiHeaders(c) { req.Header.Set(k, v) }
	resp, err := http.DefaultClient.Do(req)
	if err != nil { writeError(w, http.StatusBadGateway, "拉取模型失败: "+err.Error()); return }
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode >= 300 {
		writeError(w, http.StatusBadGateway, fmt.Sprintf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body))))
		return
	}
	var out struct {
		Data []struct{ ID string `json:"id"` } `json:"data"`
	}
	if json.Unmarshal(body, &out) != nil {
		writeError(w, http.StatusBadGateway, "模型列表格式无法识别")
		return
	}
	ids := []string{}
	for _, m := range out.Data { if m.ID != "" { ids = append(ids, m.ID) } }
	writeJSON(w, http.StatusOK, map[string]any{"models": ids, "count": len(ids)})
}

// aiTest 用一次极小的 chat completion 验证连通性,成功则标记已存连接 verified。
func (s *Server) aiTest(w http.ResponseWriter, r *http.Request) {
	c, savedID, ok := s.aiResolve(r)
	if !ok { writeError(w, http.StatusNotFound, "连接不存在"); return }
	if c.BaseURL == "" || c.Model == "" {
		writeError(w, http.StatusBadRequest, "服务地址与模型不能为空")
		return
	}
	if !strings.HasPrefix(c.BaseURL, "http://") && !strings.HasPrefix(c.BaseURL, "https://") {
		writeError(w, http.StatusBadRequest, "服务地址必须是 http(s):// 开头")
		return
	}
	payload := map[string]any{
		"model": c.Model,
		"messages": []map[string]string{{"role": "user", "content": "ping"}},
		"max_tokens": 1, "stream": false,
	}
	b, _ := json.Marshal(payload)
	url := strings.TrimRight(c.BaseURL, "/") + "/chat/completions"
	ctx, cancel := context.WithTimeout(r.Context(), 60*time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(b))
	for k, v := range aiHeaders(c) { req.Header.Set(k, v) }
	resp, err := http.DefaultClient.Do(req)
	if err != nil { writeError(w, http.StatusBadGateway, "连接失败: "+err.Error()); return }
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode >= 300 {
		writeError(w, http.StatusBadGateway, fmt.Sprintf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body))))
		return
	}
	if savedID != "" {
		cat := 读AI连接(s)
		for i := range cat.Items { if cat.Items[i].ID == savedID { cat.Items[i].Verified = true } }
		_ = 写AI连接(s, cat)
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "message": "连接测试成功"})
}

// aiGenerateCompose 用 AI 把自然语言需求生成一份 compose 草稿。
func (s *Server) aiGenerateCompose(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ID     string `json:"id"`
		Prompt string `json:"prompt"`
	}
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	if strings.TrimSpace(req.Prompt) == "" { writeError(w, http.StatusBadRequest, "请描述要部署的服务"); return }
	c := AIConnection{}
	cat := 读AI连接(s)
	for _, it := range cat.Items {
		if (req.ID != "" && it.ID == req.ID) || (req.ID == "" && it.ID == cat.DefaultID) { c = it; break }
	}
	if c.BaseURL == "" || c.Model == "" {
		writeError(w, http.StatusBadRequest, "请先配置并保存一条 AI 连接")
		return
	}
	系统提示 := "你是 Docker Compose 配置助手。只输出一份合法的 compose YAML,不要任何解释文字、不要用代码块包裹。服务用官方镜像,端口用 8080 段,数据卷用命名卷。"
	payload := map[string]any{
		"model": c.Model,
		"messages": []map[string]string{
			{"role": "system", "content": 系统提示},
			{"role": "user", "content": req.Prompt},
		},
		"max_tokens": 1024, "temperature": 0.3, "stream": false,
	}
	b, _ := json.Marshal(payload)
	url := strings.TrimRight(c.BaseURL, "/") + "/chat/completions"
	ctx, cancel := context.WithTimeout(r.Context(), 90*time.Second)
	defer cancel()
	httpReq, _ := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(b))
	for k, v := range aiHeaders(c) { httpReq.Header.Set(k, v) }
	resp, err := http.DefaultClient.Do(httpReq)
	if err != nil { writeError(w, http.StatusBadGateway, "生成失败: "+err.Error()); return }
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if resp.StatusCode >= 300 {
		writeError(w, http.StatusBadGateway, fmt.Sprintf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(body))))
		return
	}
	var out struct {
		Choices []struct {
			Message struct{ Content string `json:"content"` } `json:"message"`
		} `json:"choices"`
	}
	if json.Unmarshal(body, &out) != nil || len(out.Choices) == 0 {
		writeError(w, http.StatusBadGateway, "模型返回格式无法识别")
		return
	}
	compose := strings.TrimSpace(out.Choices[0].Message.Content)
	compose = strings.TrimPrefix(compose, "```yaml")
	compose = strings.TrimPrefix(compose, "```")
	compose = strings.TrimSuffix(compose, "```")
	writeJSON(w, http.StatusOK, map[string]string{"compose": strings.TrimSpace(compose)})
}