package main

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"os"
	"strings"
	"sync"
	"time"
)

// client is a thin session-aware wrapper around DockerMan's existing /api.
// It logs in once with the admin credentials from the environment, keeps the
// session cookie in memory and re-logs in when the server drops the session.
type client struct {
	base string
	user string
	pass string
	hc   *http.Client

	mu   sync.Mutex
	csrf string
}

var errUnauthorized = errors.New("unauthorized")

func newClient(base, user, pass string) *client {
	jar, _ := cookiejar.New(nil)
	tr := http.DefaultTransport.(*http.Transport).Clone()
	switch strings.ToLower(strings.TrimSpace(os.Getenv("DOCKERMAN_INSECURE_TLS"))) {
	case "1", "true", "yes":
		tr.TLSClientConfig = &tls.Config{InsecureSkipVerify: true} // 仅用于自签证书的本机实例
	}
	return &client{
		base: strings.TrimRight(base, "/"),
		user: user,
		pass: pass,
		hc:   &http.Client{Timeout: 60 * time.Second, Jar: jar, Transport: tr},
	}
}

func (c *client) raw(ctx context.Context, method, path string, body any, out any) error {
	var rdr io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rdr = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, rdr)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if method != http.MethodGet && c.csrf != "" {
		req.Header.Set("X-CSRF-Token", c.csrf)
	}
	resp, err := c.hc.Do(req)
	if err != nil {
		return fmt.Errorf("请求 DockerMan 失败（%s %s）：%w", method, path, err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return fmt.Errorf("读取 DockerMan 响应失败（%s %s）：%w", method, path, err)
	}
	if resp.StatusCode == http.StatusUnauthorized {
		return errUnauthorized
	}
	if resp.StatusCode >= 300 {
		var e struct {
			Error string `json:"error"`
		}
		_ = json.Unmarshal(data, &e)
		msg := strings.TrimSpace(e.Error)
		if msg == "" {
			msg = strings.TrimSpace(string(data))
		}
		return fmt.Errorf("DockerMan %s %s 返回 HTTP %d：%s", method, path, resp.StatusCode, msg)
	}
	if out != nil {
		if err := json.Unmarshal(data, out); err != nil {
			return fmt.Errorf("解析 DockerMan 响应失败（%s %s）：%w", method, path, err)
		}
	}
	return nil
}

// login must be called with c.mu held (or before any concurrent use).
func (c *client) login(ctx context.Context) error {
	if c.user == "" || c.pass == "" {
		return errors.New("缺少管理员凭据：请设置环境变量 DOCKERMAN_USERNAME 与 DOCKERMAN_PASSWORD")
	}
	var out struct {
		CSRF string `json:"csrf"`
	}
	if err := c.raw(ctx, http.MethodPost, "/api/auth/login", map[string]string{
		"username": c.user, "password": c.pass,
	}, &out); err != nil {
		if errors.Is(err, errUnauthorized) {
			return errors.New("登录 DockerMan 失败：用户名或密码错误")
		}
		return fmt.Errorf("登录 DockerMan 失败：%w", err)
	}
	c.csrf = out.CSRF
	return nil
}

// call performs one API request and retries once after a fresh login.
func (c *client) call(ctx context.Context, method, path string, body, out any) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.csrf == "" {
		if err := c.login(ctx); err != nil {
			return err
		}
	}
	err := c.raw(ctx, method, path, body, out)
	if errors.Is(err, errUnauthorized) {
		c.csrf = ""
		if loginErr := c.login(ctx); loginErr != nil {
			return loginErr
		}
		return c.raw(ctx, method, path, body, out)
	}
	return err
}

type run struct {
	ID       int64  `json:"id"`
	TaskID   *int64 `json:"task_id"`
	Source   string `json:"source"`
	Kind     string `json:"kind"`
	Target   string `json:"target"`
	Status   string `json:"status"`
	Started  int64  `json:"started"`
	Finished *int64 `json:"finished"`
	Error    string `json:"error"`
	Log      string `json:"log"`
}

// waitRun polls GET /api/runs/{id} until the run leaves the running state.
func (c *client) waitRun(ctx context.Context, id int64, timeout time.Duration) (run, error) {
	deadline := time.Now().Add(timeout)
	var last run
	for {
		var got run
		if err := c.call(ctx, http.MethodGet, fmt.Sprintf("/api/runs/%d", id), nil, &got); err != nil {
			return last, err
		}
		last = got
		if got.Status != "" && got.Status != "running" {
			return got, nil
		}
		if time.Now().After(deadline) {
			return got, fmt.Errorf("等待执行 #%d 超时（%s），它可能仍在后台运行；可用 dockerman_get_run 继续查看", id, timeout)
		}
		select {
		case <-ctx.Done():
			return got, ctx.Err()
		case <-time.After(1500 * time.Millisecond):
		}
	}
}

// lastLines keeps the tail of a run log so an agent can read what happened.
func lastLines(s string, n int) string {
	s = strings.TrimRight(s, "\n")
	if s == "" {
		return ""
	}
	lines := strings.Split(s, "\n")
	if len(lines) > n {
		lines = lines[len(lines)-n:]
	}
	return strings.Join(lines, "\n")
}