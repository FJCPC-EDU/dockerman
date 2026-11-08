package api

import (
	"context"
	"net/http"
	"strings"

	"dockerman/internal/ws"
)

// containerExec 把浏览器 WebSocket 与容器里的 shell 直通。
// 协议:客户端发送文本帧作为输入;服务端把 shell 输出用二进制帧发回。
func (s *Server) containerExec(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	shell := r.URL.Query().Get("shell")
	if shell == "" {
		shell = "/bin/sh"
	}

	// 先确认容器存在且在运行,给出可读的错误而不是空连接
	containers, err := s.engine().ListContainers(r.Context(), true)
	if err != nil {
		engineError(w, err)
		return
	}
	var 找到 bool
	for _, c := range containers {
		if c.ID == id || strings.HasPrefix(c.ID, id) || c.Name() == id {
			if c.State != "running" {
				writeError(w, http.StatusBadRequest, "容器未运行,无法打开终端")
				return
			}
			id = c.ID
			找到 = true
			break
		}
	}
	if !找到 {
		writeError(w, http.StatusNotFound, "容器不存在")
		return
	}

	conn, err := s.engine().ExecShell(r.Context(), id, shell)
	if err != nil {
		writeError(w, http.StatusBadGateway, "打开终端失败: "+err.Error())
		return
	}
	defer conn.Close()

	wsc, err := ws.Upgrade(w, r)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	defer wsc.Close()

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	// shell -> 浏览器
	go func() {
		buf := make([]byte, 8192)
		for {
			n, err := conn.Read(buf)
			if n > 0 {
				if werr := wsc.WriteBinary(buf[:n]); werr != nil {
					cancel()
					return
				}
			}
			if err != nil {
				_ = wsc.WriteClose()
				cancel()
				return
			}
		}
	}()

	// 浏览器 -> shell
	for {
		op, payload, err := wsc.ReadMessage()
		if err != nil {
			return
		}
		if op != 0x1 && op != 0x2 {
			continue
		}
		if _, err := conn.Write(payload); err != nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		default:
		}
	}
}
