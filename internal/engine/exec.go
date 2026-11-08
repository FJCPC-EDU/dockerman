package engine

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"
)

// ExecShell 在容器里启动一个交互式 shell,返回已升级的原始连接。
// 调用方负责读写并关闭该连接。失败时返回可读的错误。
func (c *Client) ExecShell(ctx context.Context, containerID, shell string) (net.Conn, error) {
	network, addr, err := c.dialTarget()
	if err != nil {
		return nil, err
	}

	// 1) 创建 exec 实例
	body, _ := json.Marshal(map[string]any{
		"AttachStdin":  true,
		"AttachStdout": true,
		"AttachStderr": true,
		"Tty":          true,
		"Cmd":          []string{shell},
	})
	var created struct {
		ID string `json:"Id"`
	}
	if err := c.Do(ctx, http.MethodPost, "/containers/"+containerID+"/exec", strings.NewReader(string(body)), &created); err != nil {
		return nil, err
	}
	if created.ID == "" {
		return nil, &Error{Status: 500, Message: "引擎未返回 exec ID"}
	}

	// 2) 手工发起 start 并劫持连接(标准库客户端无法接管升级后的裸连接)
	conn, err := net.DialTimeout(network, addr, 10*time.Second)
	if err != nil {
		return nil, fmt.Errorf("连接引擎失败: %w", err)
	}

	startBody, _ := json.Marshal(map[string]any{"Detach": false, "Tty": true})
	请求 := fmt.Sprintf("POST /%s/exec/%s/start HTTP/1.1\r\n"+
		"Host: docker\r\n"+
		"Content-Type: application/json\r\n"+
		"Content-Length: %d\r\n"+
		"Connection: Upgrade\r\n"+
		"Upgrade: tcp\r\n\r\n%s", c.APIVer, created.ID, len(startBody), startBody)
	if _, err := conn.Write([]byte(请求)); err != nil {
		conn.Close()
		return nil, fmt.Errorf("发送 exec 请求失败: %w", err)
	}

	// 3) 读响应头,101 之后剩下的字节就是 shell 的输出
	br := bufio.NewReader(conn)
	resp, err := http.ReadResponse(br, nil)
	if err != nil {
		conn.Close()
		return nil, fmt.Errorf("读取 exec 响应失败: %w", err)
	}
	if resp.StatusCode != http.StatusSwitchingProtocols {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		resp.Body.Close()
		conn.Close()
		return nil, fmt.Errorf("引擎拒绝了 exec(%d): %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}

	// 把可能已被 Reader 缓冲的字节接回连接
	return &bufferedConn{Conn: conn, r: br}, nil
}

// dialTarget 把 host 解析成 net.Dial 需要的 network/addr。
func (c *Client) dialTarget() (string, string, error) {
	h := c.Host
	switch {
	case strings.HasPrefix(h, "unix://"):
		return "unix", strings.TrimPrefix(h, "unix://"), nil
	case strings.HasPrefix(h, "tcp://"):
		return "tcp", strings.TrimPrefix(h, "tcp://"), nil
	}
	return "", "", fmt.Errorf("不支持的引擎地址: %s", h)
}

// bufferedConn 让已读入缓冲区的字节和后续连接数据接续读出。
type bufferedConn struct {
	net.Conn
	r *bufio.Reader
}

func (b *bufferedConn) Read(p []byte) (int, error) { return b.r.Read(p) }