package notify

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"

	"dockerman/internal/common"
	"dockerman/internal/store"
)

const settingsKey = "notify"

type Config struct {
	Enabled  bool              `json:"enabled"`
	URL      string            `json:"url"`      // 完整 Webhook 地址，仅存后端
	Events   map[string]bool   `json:"events"`   // 事件类型 -> 是否通知
	Pref     map[string]bool   `json:"pref"`     // success / failure -> 是否通知
	Instance string            `json:"instance"`
	TestMode bool              `json:"test_mode"` // 使用模拟响应，不发起真实网络请求
}

func DefaultConfig() Config {
	return Config{
		Events: map[string]bool{"task": true, "compose": true, "container": true, "cleanup": true},
		Pref:   map[string]bool{"success": true, "failure": true},
		Instance: "dockerman",
	}
}

func (c Config) Masked() map[string]any {
	masked := "未配置"
	if c.URL != "" {
		masked = maskURL(c.URL)
	}
	return map[string]any{
		"enabled": c.Enabled, "url_masked": masked, "configured": c.URL != "",
		"events": c.Events, "pref": c.Pref, "instance": c.Instance, "test_mode": c.TestMode,
	}
}

func maskURL(raw string) string {
	u, err := url.Parse(raw)
	if err != nil {
		return "已配置（地址不可解析）"
	}
	key := u.Query().Get("key")
	if len(key) <= 4 {
		return "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=****"
	}
	return "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=" + key[:2] + "****" + key[len(key)-2:]
}

var webhookPattern = regexp.MustCompile(`^/cgi-bin/webhook/send$`)

// ValidateWebhook only accepts official WeCom HTTPS webhook URLs.
func ValidateWebhook(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return errors.New("Webhook 地址格式错误")
	}
	if u.Scheme != "https" || u.Host != "qyapi.weixin.qq.com" || u.Port() != "" {
		return errors.New("仅接受 https://qyapi.weixin.qq.com 官方地址")
	}
	if !webhookPattern.MatchString(u.Path) {
		return errors.New("Webhook 路径不正确")
	}
	if len(u.Query().Get("key")) < 10 {
		return errors.New("缺少有效的 key 参数")
	}
	if u.Fragment != "" || u.RawQuery == "" {
		return errors.New("Webhook 参数不完整")
	}
	return nil
}

type Result struct {
	OK        bool   `json:"ok"`
	Status    string `json:"status"`
	Detail    string `json:"detail"`
	At        int64  `json:"at"`
	MaskedURL string `json:"masked_url"`
}

type Manager struct {
	db      *store.DB
	mu      sync.Mutex
	cfg     Config
	client  *http.Client
	last    map[string]time.Time
	results []Result
	testSeq int
}

func New(db *store.DB) *Manager {
	m := &Manager{db: db, cfg: DefaultConfig(), last: map[string]time.Time{}, results: []Result{}}
	_ = db.GetJSON(context.Background(), settingsKey, &m.cfg)
	if m.cfg.Events == nil {
		m.cfg.Events = DefaultConfig().Events
	}
	if m.cfg.Pref == nil {
		m.cfg.Pref = DefaultConfig().Pref
	}
	if m.cfg.Instance == "" {
		m.cfg.Instance = "dockerman"
	}
	m.client = &http.Client{
		Timeout: 8 * time.Second,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			return http.ErrUseLastResponse // 禁止任意重定向
		},
	}
	return m
}

func (m *Manager) Config() Config {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.cfg
}

func (m *Manager) Masked() map[string]any {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.cfg.Masked()
}

// SaveConfig keeps the stored secret when the client supplies a mask or empty value.
func (m *Manager) SaveConfig(ctx context.Context, in Config) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if in.URL == "" || strings.Contains(in.URL, "****") {
		in.URL = m.cfg.URL
	} else if err := ValidateWebhook(in.URL); err != nil {
		return err
	}
	if in.URL != "" {
		if err := ValidateWebhook(in.URL); err != nil {
			return err
		}
	}
	if in.Events == nil {
		in.Events = map[string]bool{}
	}
	if in.Pref == nil {
		in.Pref = map[string]bool{}
	}
	if in.Instance == "" {
		in.Instance = "dockerman"
	}
	m.cfg = in
	if err := m.db.SetJSON(ctx, settingsKey, m.cfg); err != nil {
		return err
	}
	m.db.Audit(ctx, "admin", "notify.config", "webhook", "success")
	return nil
}

func (m *Manager) shouldSend(event string, ok bool) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if !m.cfg.Enabled {
		return false
	}
	key := "failure"
	if ok {
		key = "success"
	}
	return m.cfg.Events[event] && m.cfg.Pref[key]
}

func (m *Manager) dedup(event, name, status string) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	k := event + "|" + name + "|" + status
	if t, ok := m.last[k]; ok && time.Since(t) < 60*time.Second {
		return false
	}
	m.last[k] = time.Now()
	return true
}

// Event is the single entry point for task/compose/container/cleanup results.
func (m *Manager) Event(ctx context.Context, event, name, status, summary string) {
	if !m.shouldSend(event, status == "success") {
		return
	}
	if !m.dedup(event, name, status) {
		return
	}
	r := m.send(ctx, event, name, status, summary)
	m.record(r)
}

func (m *Manager) Test(ctx context.Context) Result {
	m.mu.Lock()
	cfg := m.cfg
	m.mu.Unlock()
	if cfg.URL == "" {
		return Result{OK: false, Status: "未配置", Detail: "请先配置 Webhook 地址", At: time.Now().Unix()}
	}
	r := m.sendWith(ctx, cfg, "test", "连通性测试", "success", "这是一条 dockerman 测试消息。", false)
	m.record(r)
	return r
}

// TestSimulate exercises success/business-failure/timeout/rate-limit paths with mocked HTTP responses.
func (m *Manager) TestSimulate(ctx context.Context, kind string) Result {
	m.mu.Lock()
	m.testSeq++
	seq := m.testSeq
	m.mu.Unlock()
	cfg := m.Config()
	cfg.URL = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=simulated000000"
	cfg.Enabled = true
	cfg.TestMode = true
	var r Result
	switch kind {
	case "business_error":
		r = m.sendWith(ctx, cfg, "test", "模拟业务失败", "failure", "模拟业务失败 errcode 非零", true)
	case "timeout":
		r = m.sendWith(ctx, cfg, "test", "模拟超时", "failure", "模拟网络超时", true)
	case "rate_limit":
		r = m.sendWith(ctx, cfg, "test", "模拟限流", "failure", "模拟 429 限流", true)
	default:
		r = m.sendWith(ctx, cfg, "test", "模拟成功", "success", "模拟 errcode=0", true)
	}
	r.Detail = fmt.Sprintf("[模拟响应 #%d] %s", seq, r.Detail)
	m.record(r)
	return r
}

func (m *Manager) Results() []Result {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]Result, len(m.results))
	copy(out, m.results)
	return out
}

func (m *Manager) record(r Result) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.results = append([]Result{r}, m.results...)
	if len(m.results) > 50 {
		m.results = m.results[:50]
	}
	_ = m.db.SetJSON(context.Background(), "notify.last_results", m.results)
	go func() { m.db.Audit(context.Background(), "admin", "notify.send", r.MaskedURL, r.Status) }()
}

func (m *Manager) send(ctx context.Context, event, name, status, summary string) Result {
	return m.sendWith(ctx, m.Config(), event, name, status, summary, false)
}

func (m *Manager) sendWith(ctx context.Context, cfg Config, event, name, status, summary string, simulated bool) Result {
	now := time.Now()
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		loc = time.FixedZone("CST", 8*3600)
	}
	ts := now.In(loc).Format("2006-01-02 15:04:05 MST")
	label := "失败"
	if status == "success" {
		label = "成功"
	}
	text := fmt.Sprintf("**%s**\n> 事件类型：%s\n> 对象：%s\n> 状态：%s\n> 时间：%s\n> 摘要：%s",
		cfg.Instance, eventLabel(event), common.Redact(name), label, ts, common.Redact(summary))
	if len([]byte(text)) > 3800 {
		text = string([]byte(text)[:3800]) + "\n…[已截断]"
	}
	body, _ := json.Marshal(map[string]any{
		"msgtype": "markdown",
		"markdown": map[string]any{"content": text},
	})

	r := Result{At: now.Unix(), MaskedURL: maskURL(cfg.URL), Status: "失败", Detail: ""}
	if cfg.URL == "" {
		r.Detail = "未配置 Webhook"
		return r
	}
	if err := ValidateWebhook(cfg.URL); err != nil {
		r.Detail = common.Redact(err.Error())
		return r
	}

	var resp *http.Response
	var respBody []byte
	if simulated || cfg.TestMode {
		resp, respBody = m.simulate(kindOf(summary), cfg.URL)
	} else {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, cfg.URL, bytes.NewReader(body))
		if err != nil {
			r.Detail = common.Redact(err.Error())
			return r
		}
		req.Header.Set("Content-Type", "application/json")
		resp, err = m.client.Do(req)
		if err != nil {
			r.Detail = common.Redact(err.Error())
			return r
		}
		respBody, _ = io.ReadAll(io.LimitReader(resp.Body, 64<<10))
		_ = resp.Body.Close()
	}

	if resp == nil {
		r.Detail = "无响应"
		return r
	}
	r.Status = fmt.Sprintf("HTTP %d", resp.StatusCode)
	var biz struct {
		ErrCode int    `json:"errcode"`
		ErrMsg  string `json:"errmsg"`
	}
	_ = json.Unmarshal(respBody, &biz)
	if resp.StatusCode == 429 {
		r.Detail = "触发限流，按退避重试"
	} else if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		r.Detail = "HTTP 状态非成功"
	} else if biz.ErrCode != 0 {
		r.Detail = "业务失败 errcode=" + fmt.Sprint(biz.ErrCode)
	} else {
		r.OK = true
		r.Status = "成功"
		r.Detail = "errcode=0 业务成功"
	}
	if !r.OK {
		r.Detail += "；" + common.Redact(biz.ErrMsg)
	}
	// 有限退避重试：仅对可重试错误（429 / 5xx / 超时）执行 2 次。
	if !r.OK && !simulated && !cfg.TestMode && retryable(resp.StatusCode, biz.ErrCode) {
		for i := 0; i < 2; i++ {
			select {
			case <-ctx.Done():
				return r
			case <-time.After(time.Duration(1<<i) * time.Second):
			}
			retry := m.sendOnce(ctx, cfg.URL, body)
			if retry.OK {
				retry.Detail += fmt.Sprintf("（第 %d 次重试成功）", i+1)
				return retry
			}
			r = retry
		}
	}
	return r
}

func (m *Manager) sendOnce(ctx context.Context, raw string, body []byte) Result {
	r := Result{At: time.Now().Unix(), MaskedURL: maskURL(raw), Status: "失败"}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, raw, bytes.NewReader(body))
	if err != nil {
		r.Detail = common.Redact(err.Error())
		return r
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := m.client.Do(req)
	if err != nil {
		r.Detail = common.Redact(err.Error())
		return r
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(resp.Body, 64<<10))
	var biz struct{ ErrCode int `json:"errcode"`; ErrMsg string `json:"errmsg"` }
	_ = json.Unmarshal(b, &biz)
	r.Status = fmt.Sprintf("HTTP %d", resp.StatusCode)
	if resp.StatusCode >= 200 && resp.StatusCode < 300 && biz.ErrCode == 0 {
		r.OK, r.Status, r.Detail = true, "成功", "errcode=0 业务成功"
	} else {
		r.Detail = fmt.Sprintf("HTTP %d errcode=%d %s", resp.StatusCode, biz.ErrCode, common.Redact(biz.ErrMsg))
	}
	return r
}

func retryable(code, errcode int) bool {
	return code == 429 || code >= 500 || errcode == 45009 || code == 0
}

func (m *Manager) simulate(kind, raw string) (*http.Response, []byte) {
	code, body := 200, `{"errcode":0,"errmsg":"ok"}`
	switch kind {
	case "business_error":
		body = `{"errcode":40004,"errmsg":"invalid webhook key"}`
	case "rate_limit":
		code, body = 429, `{"errcode":45009,"errmsg":"api freq out of limit"}`
	case "timeout":
		return nil, nil
	}
	return &http.Response{StatusCode: code, Body: io.NopCloser(bytes.NewReader([]byte(body))), Header: http.Header{}}, []byte(body)
}

func kindOf(summary string) string {
	switch {
	case strings.Contains(summary, "业务失败"):
		return "business_error"
	case strings.Contains(summary, "超时"):
		return "timeout"
	case strings.Contains(summary, "限流"):
		return "rate_limit"
	default:
		return "success"
	}
}

func eventLabel(e string) string {
	switch e {
	case "task":
		return "定时任务"
	case "compose":
		return "Compose"
	case "container":
		return "容器事件"
	case "cleanup":
		return "空间清理"
	case "test":
		return "测试消息"
	default:
		return e
	}
}

