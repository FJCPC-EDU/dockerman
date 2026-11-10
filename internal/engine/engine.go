// Package engine 封装 Docker Engine HTTP API。
// 只依赖标准库,便于在没有模块代理的环境里构建。
package engine

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"runtime"
	"strings"
	"time"
)

// Client 是 Docker Engine 的轻量客户端。
// Host 形如 tcp://127.0.0.1:2375 或 unix:///var/run/docker.sock。
type Client struct {
	Host     string
	APIVer   string
	HTTP     *http.Client
	// PullHTTP 专用于镜像拉取,超时按分钟级(拉大镜像/慢源时普通 60 秒客户端会掐断读进度流)。
	PullHTTP *http.Client
}

// DefaultHost 按操作系统给出默认守护进程地址。
func DefaultHost() string {
	if runtime.GOOS == "windows" {
		// Windows 上默认走 Docker Desktop 的 TCP 端口(需在设置里开启 2375)。
		return "tcp://127.0.0.1:2375"
	}
	return "unix:///var/run/docker.sock"
}

// New 创建客户端并校验地址格式。此处不连接引擎,连接错误留给首次请求。
func New(host string) (*Client, error) {
	if host == "" {
		host = DefaultHost()
	}
	scheme, addr, err := parseHost(host)
	if err != nil {
		return nil, err
	}
	tr := &http.Transport{}
	switch scheme {
	case "unix":
		path := addr
		tr.DialContext = func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "unix", path)
		}
	case "tcp":
		target := addr
		tr.DialContext = func(ctx context.Context, _, _ string) (net.Conn, error) {
			return (&net.Dialer{}).DialContext(ctx, "tcp", target)
		}
	}
	return &Client{
		Host:     host,
		APIVer:   "v1.44",
		HTTP:     &http.Client{Transport: tr, Timeout: 60 * time.Second},
		PullHTTP: &http.Client{Transport: tr, Timeout: 30 * time.Minute},
	}, nil
}

func parseHost(host string) (scheme, addr string, err error) {
	u, e := url.Parse(host)
	if e != nil || u.Scheme == "" {
		return "", "", fmt.Errorf("引擎地址格式无效: %s", host)
	}
	s := strings.ToLower(u.Scheme)
	switch s {
	case "unix":
		if u.Path == "" {
			return "", "", fmt.Errorf("unix 地址缺少套接字路径: %s", host)
		}
		return s, u.Path, nil
	case "tcp":
		if u.Host == "" {
			return "", "", fmt.Errorf("tcp 地址缺少主机端口: %s", host)
		}
		return s, u.Host, nil
	default:
		return "", "", fmt.Errorf("不支持的引擎协议 %q(仅支持 tcp / unix)", s)
	}
}

// Do 调用引擎 API。path 以 / 开头,不含版本前缀。
func (c *Client) Do(ctx context.Context, method, path string, body io.Reader, out any) error {
	req, err := http.NewRequestWithContext(ctx, method, "http://docker"+path, body)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	req.URL.Path = "/" + c.APIVer + req.URL.Path
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return fmt.Errorf("连接 Docker 引擎失败: %w", err)
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil {
		return fmt.Errorf("读取引擎响应失败: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg := strings.TrimSpace(string(data))
		if msg == "" {
			msg = resp.Status
		}
		return &Error{Status: resp.StatusCode, Message: msg}
	}
	if out != nil && len(data) > 0 {
		if err := json.Unmarshal(data, out); err != nil {
			return fmt.Errorf("解析引擎响应失败: %w", err)
		}
	}
	return nil
}

// Error 表示引擎返回的非 2xx 响应。
type Error struct {
	Status  int
	Message string
}

func (e *Error) Error() string { return e.Message }

// Version 是 /version 的精简表示。
type Version struct {
	Version       string `json:"Version"`
	APIVersion    string `json:"ApiVersion"`
	OS            string `json:"Os"`
	Arch          string `json:"Arch"`
	KernelVersion string `json:"KernelVersion"`
}

// Ping 返回引擎是否可达与版本信息。
func (c *Client) Ping(ctx context.Context) (Version, error) {
	var v Version
	if err := c.Do(ctx, http.MethodGet, "/version", nil, &v); err != nil {
		return Version{}, err
	}
	return v, nil
}
