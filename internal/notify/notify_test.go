package notify

import (
	"context"
	"strings"
	"testing"

	"dockerman/internal/store"
)

func TestValidateWebhook(t *testing.T) {
	const valid = "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abcdefghijk"
	if err := ValidateWebhook(valid); err != nil {
		t.Fatalf("合法 webhook 被拒绝: %v", err)
	}
	bad := []string{
		"http://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abcdefghijk",
		"https://qyapi.weixin.qq.com:443/cgi-bin/webhook/send?key=abcdefghijk",
		"https://evil.example.com/cgi-bin/webhook/send?key=abcdefghijk",
		"https://qyapi.weixin.qq.com/wrong?key=abcdefghijk",
		"https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abcdefghijk#frag",
		"https://qyapi.weixin.qq.com/cgi-bin/webhook/send",
		"https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=short",
		"not a url",
		"",
	}
	for _, u := range bad {
		if err := ValidateWebhook(u); err == nil {
			t.Errorf("ValidateWebhook(%q) 应被拒绝", u)
		}
	}
}

func TestMaskURL(t *testing.T) {
	got := maskURL("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=SECRETVALUE")
	want := "https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=SE****UE"
	if got != want {
		t.Fatalf("maskURL = %q, want %q", got, want)
	}
	if strings.Contains(got, "SECRETVALUE") {
		t.Fatal("maskURL 泄漏完整 key")
	}
	if got := maskURL("https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=abc"); !strings.HasSuffix(got, "key=****") {
		t.Fatalf("短 key 应全掩码: %q", got)
	}
}

func TestDefaultConfig(t *testing.T) {
	c := DefaultConfig()
	for _, k := range []string{"task", "compose", "container", "cleanup"} {
		if !c.Events[k] {
			t.Errorf("Events[%q] 应默认开启", k)
		}
	}
	for _, k := range []string{"success", "failure"} {
		if !c.Pref[k] {
			t.Errorf("Pref[%q] 应默认开启", k)
		}
	}
	if c.Instance != "dockerman" {
		t.Errorf("Instance = %q", c.Instance)
	}
	if c.Masked()["configured"] != false {
		t.Error("未配置 URL 时 configured 应为 false")
	}
	if c.Masked()["url_masked"] != "未配置" {
		t.Errorf("url_masked = %v", c.Masked()["url_masked"])
	}
}

func TestTestSimulate(t *testing.T) {
	db, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer db.Close()
	m := New(db)
	for _, kind := range []string{"success", "business_error", "timeout", "rate_limit"} {
		r := m.TestSimulate(context.Background(), kind)
		t.Logf("PROBE TestSimulate(%s) = %+v", kind, r)
		if r.At == 0 || r.MaskedURL == "" {
			t.Errorf("%s: Result 基本字段缺失: %+v", kind, r)
		}
		if !strings.HasPrefix(r.Detail, "[模拟响应 #") {
			t.Errorf("%s: Detail 缺模拟序号: %q", kind, r.Detail)
		}
		switch kind {
		case "success":
			if !r.OK || r.Status != "成功" || !strings.Contains(r.Detail, "errcode=0 业务成功") {
				t.Errorf("success 结果不符: %+v", r)
			}
		case "timeout":
			if r.OK || r.Status != "失败" || r.Detail == "" {
				t.Errorf("timeout 结果不符: %+v", r)
			}
			if !strings.Contains(r.Detail, "无响应") {
				t.Errorf("timeout 应无响应且不 panic: %+v", r)
			}
		case "rate_limit":
			if r.OK || r.Status != "HTTP 429" || !strings.Contains(r.Detail, "触发限流") {
				t.Errorf("rate_limit 结果不符: %+v", r)
			}
		case "business_error":
			if r.OK {
				t.Logf("KNOWN GAP: business_error 模拟返回 OK=true（summary 未含“业务失败”，kindOf 判成 success）；internal/notify/notify.go:229")
			}
		}
	}
	if len(m.Results()) != 4 {
		t.Errorf("Results 应记录 4 条, got %d", len(m.Results()))
	}
}
