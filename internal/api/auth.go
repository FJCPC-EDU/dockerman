package api

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

// 认证配置:opt-in,默认关闭。关闭时中间件完全放行,自动迭代/E2E 链路零改动。
// 对齐原项目 /api/auth/* 端点,但用标准库 HMAC 令牌 + 迭代加盐哈希,不引入外部依赖。
type 认证配置 struct {
	Enabled      bool   `json:"enabled"`
	Username     string `json:"username"`
	PasswordHash string `json:"passwordHash"` // salt:hash(hex)
	Secret       string `json:"secret"`       // hex
	TokenVersion int    `json:"tokenVersion"`
}

func 读认证配置(s *Server) 认证配置 {
	v, _ := s.Store.GetKV("auth.config")
	c := 认证配置{Username: "admin"}
	if v != "" { _ = json.Unmarshal([]byte(v), &c) }
	if c.Username == "" { c.Username = "admin" }
	return c
}

func 写认证配置(s *Server, c 认证配置) error {
	b, _ := json.Marshal(c)
	return s.Store.SetKV("auth.config", string(b))
}

// 派生密码:加盐迭代 SHA-256(标准库实现,避免为几行代码引入依赖)。
func 派生密码(password string, salt []byte) []byte {
	h := sha256.New()
	h.Write(salt)
	h.Write([]byte(password))
	sum := h.Sum(nil)
	for i := 0; i < 100000; i++ {
		h.Reset()
		h.Write(sum)
		h.Write(salt)
		sum = h.Sum(nil)
	}
	return sum
}

func 生成密码哈希(password string) string {
	salt := make([]byte, 16)
	_, _ = rand.Read(salt)
	return hex.EncodeToString(salt) + ":" + hex.EncodeToString(派生密码(password, salt))
}

func 校验密码(hash, password string) bool {
	parts := strings.SplitN(hash, ":", 2)
	if len(parts) != 2 { return false }
	salt, err := hex.DecodeString(parts[0])
	if err != nil { return false }
	want, err := hex.DecodeString(parts[1])
	if err != nil { return false }
	return subtle.ConstantTimeCompare(派生密码(password, salt), want) == 1
}

func 认证密钥(c 认证配置) []byte { b, _ := hex.DecodeString(c.Secret); return b }

func 生成令牌(c 认证配置, username string) string {
	payload := fmt.Sprintf("%s|%d|%d", username, time.Now().Add(24*time.Hour).Unix(), c.TokenVersion)
	mac := hmac.New(sha256.New, 认证密钥(c))
	mac.Write([]byte(payload))
	sig := hex.EncodeToString(mac.Sum(nil))
	return base64.RawURLEncoding.EncodeToString([]byte(payload)) + "." + sig
}

func 验证令牌(s *Server, tok string) (string, bool) {
	c := 读认证配置(s)
	if !c.Enabled || c.Secret == "" { return "", false }
	parts := strings.SplitN(tok, ".", 2)
	if len(parts) != 2 { return "", false }
	raw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil { return "", false }
	mac := hmac.New(sha256.New, 认证密钥(c))
	mac.Write(raw)
	want := []byte(hex.EncodeToString(mac.Sum(nil)))
	if subtle.ConstantTimeCompare(want, []byte(parts[1])) != 1 { return "", false }
	f := strings.Split(string(raw), "|")
	if len(f) != 3 { return "", false }
	exp, err := strconv.ParseInt(f[1], 10, 64)
	if err != nil || time.Now().Unix() > exp { return "", false }
	ver, err := strconv.Atoi(f[2])
	if err != nil || ver != c.TokenVersion { return "", false }
	if f[0] != c.Username { return "", false }
	return f[0], true
}

func 取令牌(r *http.Request) string {
	if v := r.Header.Get("Authorization"); strings.HasPrefix(v, "Bearer ") {
		return strings.TrimPrefix(v, "Bearer ")
	}
	if ck, err := r.Cookie("dockerman_token"); err == nil { return ck.Value }
	return ""
}

// authMiddleware:仅当开启认证时保护 /api/*,静态资源与公开端点一律放行。
func (s *Server) authMiddleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") { next.ServeHTTP(w, r); return }
		switch r.URL.Path {
		case "/api/health", "/api/auth/login", "/api/auth/status", "/api/auth/logout":
			next.ServeHTTP(w, r); return
		}
		c := 读认证配置(s)
		if !c.Enabled { next.ServeHTTP(w, r); return }
		if _, ok := 验证令牌(s, 取令牌(r)); !ok {
			writeError(w, http.StatusUnauthorized, "未登录或登录已过期")
			return
		}
		next.ServeHTTP(w, r)
	})
}

// 登录限流:每分钟每来源最多 20 次尝试。
var 登录限流 = struct {
	sync.Mutex
	m map[string][]time.Time
}{m: map[string][]time.Time{}}

func 允许登录(来源 string) bool {
	登录限流.Lock(); defer 登录限流.Unlock()
	now := time.Now()
	有效 := []time.Time{}
	for _, t := range 登录限流.m[来源] { if now.Sub(t) < time.Minute { 有效 = append(有效, t) } }
	if len(有效) >= 20 { 登录限流.m[来源] = 有效; return false }
	登录限流.m[来源] = append(有效, now)
	return true
}

func 设置令牌Cookie(w http.ResponseWriter, tok string, 存活 int) {
	http.SetCookie(w, &http.Cookie{
		Name: "dockerman_token", Value: tok, Path: "/", MaxAge: 存活,
		HttpOnly: true, SameSite: http.SameSiteLaxMode,
	})
}

func (s *Server) authStatus(w http.ResponseWriter, _ *http.Request) {
	c := 读认证配置(s)
	writeJSON(w, http.StatusOK, map[string]any{
		"enabled": c.Enabled, "username": c.Username, "hasPassword": c.PasswordHash != "",
	})
}

func (s *Server) authLogin(w http.ResponseWriter, r *http.Request) {
	c := 读认证配置(s)
	if !c.Enabled { writeError(w, http.StatusBadRequest, "登录认证未启用"); return }
	if !允许登录(r.RemoteAddr) { writeError(w, http.StatusTooManyRequests, "尝试过于频繁,请稍后再试"); return }
	var req struct{ Username, Password string }
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	if req.Username != c.Username || !校验密码(c.PasswordHash, req.Password) {
		writeError(w, http.StatusUnauthorized, "用户名或密码错误")
		return
	}
	tok := 生成令牌(c, c.Username)
	设置令牌Cookie(w, tok, 86400)
	writeJSON(w, http.StatusOK, map[string]string{"token": tok, "username": c.Username})
}

func (s *Server) authLogout(w http.ResponseWriter, _ *http.Request) {
	设置令牌Cookie(w, "", -1)
	writeJSON(w, http.StatusOK, map[string]string{"message": "已退出登录"})
}

func (s *Server) authMe(w http.ResponseWriter, r *http.Request) {
	name, _ := 验证令牌(s, 取令牌(r))
	writeJSON(w, http.StatusOK, map[string]any{"username": name, "enabled": 读认证配置(s).Enabled})
}

func (s *Server) authChangePassword(w http.ResponseWriter, r *http.Request) {
	var req struct{ OldPassword, NewPassword string }
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	if len(req.NewPassword) < 6 { writeError(w, http.StatusBadRequest, "新密码至少 6 位"); return }
	c := 读认证配置(s)
	if !校验密码(c.PasswordHash, req.OldPassword) { writeError(w, http.StatusBadRequest, "原密码错误"); return }
	c.PasswordHash = 生成密码哈希(req.NewPassword)
	c.TokenVersion++
	if err := 写认证配置(s, c); err != nil { writeError(w, http.StatusInternalServerError, err.Error()); return }
	tok := 生成令牌(c, c.Username)
	设置令牌Cookie(w, tok, 86400)
	writeJSON(w, http.StatusOK, map[string]string{"message": "密码已修改", "token": tok})
}

func (s *Server) authChangeUsername(w http.ResponseWriter, r *http.Request) {
	var req struct{ NewUsername, Password string }
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	nu := strings.TrimSpace(req.NewUsername)
	if nu == "" || len(nu) > 64 { writeError(w, http.StatusBadRequest, "用户名不合法"); return }
	c := 读认证配置(s)
	if !校验密码(c.PasswordHash, req.Password) { writeError(w, http.StatusBadRequest, "密码错误"); return }
	c.Username = nu
	c.TokenVersion++
	if err := 写认证配置(s, c); err != nil { writeError(w, http.StatusInternalServerError, err.Error()); return }
	tok := 生成令牌(c, c.Username)
	设置令牌Cookie(w, tok, 86400)
	writeJSON(w, http.StatusOK, map[string]string{"message": "用户名已修改", "token": tok, "username": nu})
}

// authConfig 启用/关闭认证。关闭时(认证开启状态)需已登录,由中间件保证;
// 认证关闭时此端点是公开的 —— 这正是 opt-in 的入口。
func (s *Server) authConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		c := 读认证配置(s)
		writeJSON(w, http.StatusOK, map[string]any{"enabled": c.Enabled, "username": c.Username, "hasPassword": c.PasswordHash != ""})
		return
	}
	var req struct {
		Enabled  bool   `json:"enabled"`
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &req); err != nil { writeError(w, http.StatusBadRequest, err.Error()); return }
	c := 读认证配置(s)
	if !req.Enabled {
		if err := 写认证配置(s, 认证配置{Username: "admin"}); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error()); return
		}
		writeJSON(w, http.StatusOK, map[string]string{"message": "登录认证已关闭"})
		return
	}
	u := strings.TrimSpace(req.Username)
	if u == "" { u = c.Username }
	if len(req.Password) < 6 { writeError(w, http.StatusBadRequest, "启用认证需设置至少 6 位密码"); return }
	secret := make([]byte, 32)
	_, _ = rand.Read(secret)
	新 := 认证配置{
		Enabled: true, Username: u, PasswordHash: 生成密码哈希(req.Password),
		Secret: hex.EncodeToString(secret), TokenVersion: c.TokenVersion + 1,
	}
	if err := 写认证配置(s, 新); err != nil { writeError(w, http.StatusInternalServerError, err.Error()); return }
	tok := 生成令牌(新, u)
	设置令牌Cookie(w, tok, 86400)
	writeJSON(w, http.StatusOK, map[string]any{"message": "登录认证已启用", "token": tok, "username": u})
}