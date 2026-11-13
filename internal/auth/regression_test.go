package auth

import (
	"context"
	"dockerman/internal/store"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSixCharacterInitUsernameAndSuccessfulLogins(t *testing.T) {
	dir := t.TempDir()
	db, err := store.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	token, err := BootstrapToken(dir)
	if err != nil {
		t.Fatal(err)
	}
	a := New(db, dir, false)
	mux := http.NewServeMux()
	a.InitRoutes(mux)
	post := func(path string, body any, cookie *http.Cookie) *httptest.ResponseRecorder {
		bytes, _ := json.Marshal(body)
		req := httptest.NewRequest("POST", path, strings.NewReader(string(bytes)))
		req.RemoteAddr = "192.0.2.10:1234"
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, req)
		return rec
	}
	r := post("/api/auth/init", map[string]string{"token": token, "username": "operator", "password": "12345"}, nil)
	if r.Code != 400 {
		t.Fatalf("short password status=%d", r.Code)
	}
	if _, err := os.Stat(filepath.Join(dir, "bootstrap-token")); err != nil {
		t.Fatal("validation consumed bootstrap token", err)
	}
	r = post("/api/auth/init", map[string]string{"token": token, "username": "operator", "password": "123456"}, nil)
	if r.Code != 200 {
		t.Fatalf("six characters init: %d %s", r.Code, r.Body)
	}
	if _, err := os.Stat(filepath.Join(dir, "bootstrap-token")); !os.IsNotExist(err) {
		t.Fatal("used token still present")
	}
	if err := db.CreateAdmin(context.Background(), "another", "hash"); err == nil {
		t.Fatal("second administrator accepted")
	}
	r = post("/api/auth/login", map[string]string{"username": "another", "password": "123456"}, nil)
	if r.Code != 401 {
		t.Fatalf("wrong username accepted: %d", r.Code)
	}
	for i := 0; i < 7; i++ {
		r = post("/api/auth/login", map[string]string{"username": "operator", "password": "123456"}, nil)
		if r.Code != 200 {
			t.Fatalf("successful login %d locked out: %d", i, r.Code)
		}
	}
	cookies := r.Result().Cookies()
	if len(cookies) == 0 {
		t.Fatal("missing session cookie")
	}
	r = post("/api/auth/status", map[string]string{}, cookies[0])
	if !strings.Contains(r.Body.String(), `"username":"operator"`) {
		t.Fatal(r.Body.String())
	}
	if r := post("/api/auth/logout", map[string]string{}, cookies[0]); r.Code != 403 {
		t.Fatalf("logout missing CSRF: %d", r.Code)
	}
}

func TestPasswordLengthAndClientIP(t *testing.T) {
	for _, s := range []string{"123456", "密码测试六字"} {
		if err := passwordError(s); err != "" {
			t.Fatal(err)
		}
	}
	for _, s := range []string{"12345", strings.Repeat("a", 73), "密码测试"} {
		if passwordError(s) == "" {
			t.Fatalf("accepted %q", s)
		}
	}
	r := httptest.NewRequest("POST", "/", nil)
	r.RemoteAddr = "[2001:db8::1]:54321"
	r.Header.Set("X-Forwarded-For", "203.0.113.7")
	if got := clientIP(r); got != "2001:db8::1" {
		t.Fatal(got)
	}
}
