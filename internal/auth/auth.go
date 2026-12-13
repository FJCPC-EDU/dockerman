package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"log"
	"net"
	"net/http"
	"path/filepath"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"dockerman/internal/store"
	"golang.org/x/crypto/bcrypt"
)

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return hex.EncodeToString(b)
}

func hashToken(t string) string {
	h := sha256.Sum256([]byte(t))
	return hex.EncodeToString(h[:])
}

// BootstrapToken is a one-time local token; it is printed to stdout and written to /data.
func BootstrapToken(dataDir string) (string, error) {
	p := filepath.Join(dataDir, "bootstrap-token")
	if b, err := readFile(p); err == nil && len(b) >= 32 {
		return strings.TrimSpace(string(b)), nil
	}
	t := randomHex(24)
	if err := writeFile(p, []byte(t+"\n"), 0600); err != nil {
		return "", err
	}
	return t, nil
}

func ConsumeBootstrap(dataDir string, provided string) bool {
	p := filepath.Join(dataDir, "bootstrap-token")
	b, err := readFile(p)
	if err != nil {
		return false
	}
	if subtle.ConstantTimeCompare([]byte(strings.TrimSpace(string(b))), []byte(provided)) != 1 {
		return false
	}
	_ = removeFile(p)
	return true
}

func readFile(p string) ([]byte, error)            { return osReadFile(p) }
func writeFile(p string, b []byte, m uint32) error { return osWriteFile(p, b, m) }
func removeFile(p string) error                    { return osRemove(p) }

type limiter struct {
	mu      sync.Mutex
	attempt map[string][]time.Time
}

func (l *limiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	arr := l.attempt[key][:0]
	for _, t := range l.attempt[key] {
		if now.Sub(t) < 10*time.Minute {
			arr = append(arr, t)
		}
	}
	l.attempt[key] = arr
	if len(arr) >= 5 {
		return false
	}
	l.attempt[key] = append(arr, now)
	return true
}

func (l *limiter) reset(key string) {
	l.mu.Lock()
	delete(l.attempt, key)
	l.mu.Unlock()
}

func passwordError(password string) string {
	if utf8.RuneCountInString(password) < 6 {
		return "密码至少 6 位"
	}
	if len(password) > 72 {
		return "密码过长（UTF-8 编码长度上限为 72）"
	}
	return ""
}

type Auth struct {
	db      *store.DB
	dataDir string
	lim     *limiter
	secure  bool
}

func New(db *store.DB, dataDir string, secureCookies bool) *Auth {
	return &Auth{db: db, dataDir: dataDir, lim: &limiter{attempt: map[string][]time.Time{}}, secure: secureCookies}
}

func (a *Auth) InitRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /api/auth/status", a.status)
	mux.HandleFunc("POST /api/auth/init", a.init)
	mux.HandleFunc("POST /api/auth/login", a.login)
	mux.HandleFunc("POST /api/auth/logout", a.Require(a.logout))
	mux.HandleFunc("POST /api/auth/password", a.Require(a.password))
}

func (a *Auth) writeJSON(w http.ResponseWriter, code int, v any) {
	writeJSON(w, code, v)
}

func (a *Auth) status(w http.ResponseWriter, r *http.Request) {
	has, err := a.db.HasAdmin(r.Context())
	if err != nil {
		a.writeJSON(w, 500, map[string]any{"error": err.Error()})
		return
	}
	_, csrf, ok := a.session(r)
	name := ""
	if ok {
		name, _ = a.db.AdminName(r.Context())
	}
	a.writeJSON(w, 200, map[string]any{"initialized": has, "authenticated": ok, "csrf": csrf, "username": name})
}

func (a *Auth) init(w http.ResponseWriter, r *http.Request) {
	has, err := a.db.HasAdmin(r.Context())
	if err != nil {
		a.writeJSON(w, 500, map[string]any{"error": err.Error()})
		return
	}
	if has {
		a.writeJSON(w, 409, map[string]any{"error": "已初始化，入口已关闭"})
		return
	}
	var in struct {
		Token    string `json:"token"`
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decode(r, &in); err != nil {
		a.writeJSON(w, 400, map[string]any{"error": err.Error()})
		return
	}
	in.Username = strings.TrimSpace(in.Username)
	if in.Username == "" || len(in.Username) > 64 {
		a.writeJSON(w, 400, map[string]any{"error": "用户名的 UTF-8 编码长度须在 1–64 之间"})
		return
	}
	if message := passwordError(in.Password); message != "" {
		a.writeJSON(w, 400, map[string]any{"error": message})
		return
	}
	b, err := readFile(filepath.Join(a.dataDir, "bootstrap-token"))
	if err != nil || subtle.ConstantTimeCompare([]byte(strings.TrimSpace(string(b))), []byte(in.Token)) != 1 {
		a.writeJSON(w, 403, map[string]any{"error": "一次性初始化令牌无效"})
		return
	}
	h, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		a.writeJSON(w, 500, map[string]any{"error": err.Error()})
		return
	}
	if err := a.db.CreateAdmin(r.Context(), strings.TrimSpace(in.Username), string(h)); err != nil {
		a.writeJSON(w, 409, map[string]any{"error": err.Error()})
		return
	}
	if err := removeFile(filepath.Join(a.dataDir, "bootstrap-token")); err != nil {
		log.Printf("cleanup consumed bootstrap token: %v", err)
	}
	a.db.Audit(r.Context(), in.Username, "init", "admin", "success")
	a.writeJSON(w, 200, map[string]any{"ok": true})
}

func (a *Auth) login(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decode(r, &in); err != nil {
		a.writeJSON(w, 400, map[string]any{"error": err.Error()})
		return
	}
	key := clientIP(r)
	if !a.lim.allow(key) {
		a.writeJSON(w, 429, map[string]any{"error": "尝试过于频繁，请 10 分钟后重试"})
		return
	}
	hash, err := a.db.AdminHash(r.Context())
	name, nameErr := a.db.AdminName(r.Context())
	passwordOK := bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Password)) == nil
	if err != nil || nameErr != nil || name != strings.TrimSpace(in.Username) || !passwordOK {
		log.Printf("failed login from %s", key)
		a.db.Audit(r.Context(), in.Username, "login", "admin", "failure")
		a.writeJSON(w, 401, map[string]any{"error": "用户名或密码错误"})
		return
	}
	a.lim.reset(key)
	token := randomHex(32)
	csrf := randomHex(24)
	exp, err := a.db.CreateSession(r.Context(), hashToken(token), csrf)
	if err != nil {
		a.writeJSON(w, 500, map[string]any{"error": err.Error()})
		return
	}
	http.SetCookie(w, &http.Cookie{
		Name: store.CookieName, Value: token, Path: "/", HttpOnly: true,
		SameSite: http.SameSiteStrictMode, Secure: a.secure, Expires: exp, MaxAge: int(time.Until(exp).Seconds()),
	})
	a.db.Audit(r.Context(), in.Username, "login", "admin", "success")
	a.writeJSON(w, 200, map[string]any{"ok": true, "csrf": csrf})
}

func (a *Auth) session(r *http.Request) (tokenHash, csrf string, ok bool) {
	c, err := r.Cookie(store.CookieName)
	if err != nil || c.Value == "" {
		return "", "", false
	}
	tokenHash = hashToken(c.Value)
	csrf, ok, err = a.db.Session(r.Context(), tokenHash)
	if err != nil || !ok {
		return "", "", false
	}
	return tokenHash, csrf, true
}

func (a *Auth) logout(w http.ResponseWriter, r *http.Request) {
	th, _, ok := a.session(r)
	if ok {
		_ = a.db.DeleteSession(r.Context(), th)
	}
	http.SetCookie(w, &http.Cookie{Name: store.CookieName, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: a.secure})
	a.writeJSON(w, 200, map[string]any{"ok": true})
}

func (a *Auth) password(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Old string `json:"old"`
		New string `json:"new"`
	}
	if err := decode(r, &in); err != nil {
		a.writeJSON(w, 400, map[string]any{"error": err.Error()})
		return
	}
	hash, _ := a.db.AdminHash(r.Context())
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Old)) != nil {
		a.writeJSON(w, 401, map[string]any{"error": "原密码错误"})
		return
	}
	if message := passwordError(in.New); message != "" {
		a.writeJSON(w, 400, map[string]any{"error": message})
		return
	}
	h, err := bcrypt.GenerateFromPassword([]byte(in.New), bcrypt.DefaultCost)
	if err != nil {
		a.writeJSON(w, 500, map[string]any{"error": err.Error()})
		return
	}
	if err := a.db.UpdatePassword(r.Context(), string(h)); err != nil {
		a.writeJSON(w, 500, map[string]any{"error": err.Error()})
		return
	}
	a.db.Audit(r.Context(), "admin", "password", "admin", "success")
	a.writeJSON(w, 200, map[string]any{"ok": true})
}

// Require wraps a handler with session validation and CSRF protection on writes.
func (a *Auth) Require(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		_, csrf, ok := a.session(r)
		if !ok {
			a.writeJSON(w, 401, map[string]any{"error": "未登录", "code": "unauthorized"})
			return
		}
		if r.Method == http.MethodPost || r.Method == http.MethodPut || r.Method == http.MethodDelete || r.Method == http.MethodPatch {
			got := r.Header.Get("X-CSRF-Token")
			if got == "" || subtle.ConstantTimeCompare([]byte(got), []byte(csrf)) != 1 {
				a.writeJSON(w, 403, map[string]any{"error": "CSRF 校验失败", "code": "csrf"})
				return
			}
		}
		next(w, r)
	}
}

// User extracts nothing sensitive; only used for audit actor labels.
func (a *Auth) User(r *http.Request) string {
	if _, _, ok := a.session(r); ok {
		name, _ := a.db.AdminName(r.Context())
		return name
	}
	return ""
}

func clientIP(r *http.Request) string {
	// Only the TCP peer is trusted; arbitrary forwarded headers must not bypass lockout.
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr
}
