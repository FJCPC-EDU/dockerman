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

	"dockerman/internal/store"
)

// 通知渠道类型(对齐原项目)
var 通知类型 = map[string]string{
	"webhook": "自定义 Webhook", "wecom": "企业微信", "ntfy": "ntfy",
	"gotify": "Gotify", "bark": "Bark", "pushplus": "PushPlus",
}

func 合法通知类型(t string) bool { _, ok := 通知类型[t]; return ok }

func (s *Server) listChannels(w http.ResponseWriter, _ *http.Request) {
	out := s.Store.Channels()
	if out == nil { out = []store.NotificationChannel{} }
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) createChannel(w http.ResponseWriter, r *http.Request) {
	var req store.NotificationChannel
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if msg := 校验渠道(req); msg != "" {
		writeError(w, http.StatusBadRequest, msg)
		return
	}
	ch, err := s.Store.CreateChannel(req)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusCreated, ch)
}

func (s *Server) updateChannel(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	var req store.NotificationChannel
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	req.ID = id
	if msg := 校验渠道(req); msg != "" {
		writeError(w, http.StatusBadRequest, msg)
		return
	}
	ch, err := s.Store.UpdateChannel(req)
	if err != nil {
		if err.Error() == "渠道不存在" { writeError(w, http.StatusNotFound, err.Error()); return }
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ch)
}

func (s *Server) deleteChannel(w http.ResponseWriter, r *http.Request) {
	if err := s.Store.DeleteChannel(r.PathValue("id")); err != nil {
		writeError(w, http.StatusNotFound, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "渠道已删除"})
}

// testChannel 向渠道发一条测试通知。
func (s *Server) testChannel(w http.ResponseWriter, r *http.Request) {
	ch, ok := s.Store.ChannelByID(r.PathValue("id"))
	if !ok {
		writeError(w, http.StatusNotFound, "渠道不存在")
		return
	}
	if err := 发送通知(r.Context(), ch, "Dockerman 测试通知", "这是一条来自 Dockerman 的测试消息"); err != nil {
		writeError(w, http.StatusBadGateway, "发送失败: "+err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"message": "测试通知已发送"})
}

// notifyAll 向所有启用的渠道广播一条消息,并尊重用户的事件偏好。
func (s *Server) notifyAll(标题, 内容 string, 事件 string) {
	偏好, 已设置 := s.Store.GetKV("notify.prefs")
	// 未设置偏好时默认发送;设置后只发勾选的事件
	if 已设置 && 偏好 != "" && !strings.Contains(","+偏好+",", ","+事件+",") {
		return
	}
	for _, ch := range s.Store.Channels() {
		if ch.Enabled {
			_ = 发送通知(context.Background(), ch, 标题, 内容)
		}
	}
}

func 校验渠道(ch store.NotificationChannel) string {
	if strings.TrimSpace(ch.Name) == "" { return "渠道名称不能为空" }
	if !合法通知类型(ch.Type) { return "不支持的渠道类型: " + ch.Type }
	if ch.Config == nil { ch.Config = map[string]string{} }
	switch ch.Type {
	case "webhook", "wecom":
		if strings.TrimSpace(ch.Config["url"]) == "" { return "Webhook 地址不能为空" }
	case "ntfy":
		if strings.TrimSpace(ch.Config["topic"]) == "" { return "ntfy Topic 不能为空" }
	case "gotify":
		if strings.TrimSpace(ch.Config["url"]) == "" { return "Gotify 地址不能为空" }
	case "bark":
		if strings.TrimSpace(ch.Config["key"]) == "" { return "Bark Key 不能为空" }
	case "pushplus":
		if strings.TrimSpace(ch.Config["token"]) == "" { return "PushPlus Token 不能为空" }
	}
	return ""
}

// 发送通知 按类型构造请求并发出。
func 发送通知(ctx context.Context, ch store.NotificationChannel, 标题, 内容 string) error {
	c := &http.Client{Timeout: 15 * time.Second}
	var url string
	var body []byte
	switch ch.Type {
	case "webhook":
		url = ch.Config["url"]
		body, _ = json.Marshal(map[string]string{"title": 标题, "message": 内容, "text": 标题 + "\n" + 内容})
	case "wecom":
		url = ch.Config["url"]
		body, _ = json.Marshal(map[string]any{
			"msgtype": "text", "text": map[string]string{"content": 标题 + "\n" + 内容},
		})
	case "ntfy":
		topic := ch.Config["topic"]
		base := strings.TrimSpace(ch.Config["baseUrl"])
		if base == "" { base = "https://ntfy.sh" }
		url = strings.TrimRight(base, "/") + "/" + topic
		body = []byte(标题 + "\n" + 内容)
	case "gotify":
		url = strings.TrimRight(ch.Config["url"], "/") + "/message?token=" + ch.Config["token"]
		body, _ = json.Marshal(map[string]any{"title": 标题, "message": 内容, "priority": 5})
	case "bark":
		base := strings.TrimSpace(ch.Config["baseUrl"])
		if base == "" { base = "https://api.day.app" }
		url = strings.TrimRight(base, "/") + "/" + ch.Config["key"]
		body, _ = json.Marshal(map[string]string{"title": 标题, "body": 内容})
	case "pushplus":
		url = "http://www.pushplus.plus/send"
		body, _ = json.Marshal(map[string]string{
			"token": ch.Config["token"], "title": 标题, "content": 内容, "template": "txt",
		})
	default:
		return fmt.Errorf("未知渠道类型: %s", ch.Type)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(body))
	if err != nil { return err }
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.Do(req)
	if err != nil { return err }
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(respBody)))
	}
	return nil
}