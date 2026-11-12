package auth

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"dockerman/internal/store"
	"golang.org/x/crypto/bcrypt"
)

func TestBootstrapToken(t *testing.T) {
	dir := t.TempDir()
	tok1, err := BootstrapToken(dir)
	if err != nil || len(tok1) < 32 {
		t.Fatalf("BootstrapToken = (%q, %v)", tok1, err)
	}
	tok2, err := BootstrapToken(dir)
	if err != nil || tok2 != tok1 {
		t.Fatalf("BootstrapToken 非幂等: %q vs %q (%v)", tok1, tok2, err)
	}
	p := filepath.Join(dir, "bootstrap-token")
	if _, err := os.Stat(p); err != nil {
		t.Fatalf("令牌文件缺失: %v", err)
	}
	if ConsumeBootstrap(dir, "wrong-token") {
		t.Fatal("错误令牌竟消费成功")
	}
	if _, err := os.Stat(p); err != nil {
		t.Fatal("错误消费不应删文件")
	}
	if !ConsumeBootstrap(dir, tok1) {
		t.Fatal("正确令牌应消费成功")
	}
	if _, err := os.Stat(p); !os.IsNotExist(err) {
		t.Fatalf("成功后令牌文件应被删除 (一次性): %v", err)
	}
	if ConsumeBootstrap(dir, tok1) {
		t.Fatal("二次消费应失败")
	}
}

func TestBcryptHashCompare(t *testing.T) {
	h, err := bcrypt.GenerateFromPassword([]byte("correct horse battery"), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	if err := bcrypt.CompareHashAndPassword(h, []byte("correct horse battery")); err != nil {
		t.Errorf("正确口令比对失败: %v", err)
	}
	if err := bcrypt.CompareHashAndPassword(h, []byte("wrong")); err == nil {
		t.Error("错误口令应比对失败")
	}
}

func TestLimiterLockout(t *testing.T) {
	l := &limiter{attempt: map[string][]time.Time{}}
	for i := 1; i <= 5; i++ {
		if !l.allow("1.2.3.4") {
			t.Fatalf("第 %d 次应放行", i)
		}
	}
	for i := 6; i <= 8; i++ {
		if l.allow("1.2.3.4") {
			t.Fatalf("第 %d 次应触发锁定", i)
		}
	}
	if !l.allow("9.9.9.9") {
		t.Fatal("不同 key 不应受锁定影响")
	}
}

func TestRequire(t *testing.T) {
	ctx := context.Background()
	db, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("store.Open: %v", err)
	}
	defer db.Close()
	a := New(db, t.TempDir(), false)
	h := a.Require(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusNoContent) })

	// 无 Cookie
	rec := httptest.NewRecorder()
	h(rec, httptest.NewRequest(http.MethodGet, "/api/x", nil))
	if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Body.String(), `"code":"unauthorized"`) {
		t.Fatalf("无 Cookie = (%d, %q)", rec.Code, rec.Body.String())
	}

	token, csrf := "raw-session-token", "csrf-value"
	exp, err := db.CreateSession(ctx, hashToken(token), csrf)
	if err != nil {
		t.Fatalf("CreateSession: %v", err)
	}
	if !exp.After(time.Now()) {
		t.Fatalf("CreateSession exp 应在未来: %v", exp)
	}

	// POST 缺 CSRF
	req := httptest.NewRequest(http.MethodPost, "/api/x", strings.NewReader(`{}`))
	req.AddCookie(&http.Cookie{Name: store.CookieName, Value: token})
	rec = httptest.NewRecorder()
	h(rec, req)
	if rec.Code != http.StatusForbidden || !strings.Contains(rec.Body.String(), "csrf") {
		t.Fatalf("缺 CSRF = (%d, %q)", rec.Code, rec.Body.String())
	}

	// POST 错误 CSRF
	req = httptest.NewRequest(http.MethodPost, "/api/x", strings.NewReader(`{}`))
	req.AddCookie(&http.Cookie{Name: store.CookieName, Value: token})
	req.Header.Set("X-CSRF-Token", "wrong")
	rec = httptest.NewRecorder()
	h(rec, req)
	if rec.Code != http.StatusForbidden {
		t.Fatalf("错误 CSRF = %d, want 403", rec.Code)
	}

	// POST 正确 CSRF 放行
	req = httptest.NewRequest(http.MethodPost, "/api/x", strings.NewReader(`{}`))
	req.AddCookie(&http.Cookie{Name: store.CookieName, Value: token})
	req.Header.Set("X-CSRF-Token", csrf)
	rec = httptest.NewRecorder()
	h(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("正确 CSRF = %d, want 204", rec.Code)
	}

	// GET 已登录无需 CSRF
	req = httptest.NewRequest(http.MethodGet, "/api/x", nil)
	req.AddCookie(&http.Cookie{Name: store.CookieName, Value: token})
	rec = httptest.NewRecorder()
	h(rec, req)
	if rec.Code != http.StatusNoContent {
		t.Fatalf("GET 已登录 = %d, want 204", rec.Code)
	}
}
