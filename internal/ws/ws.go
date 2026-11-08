// Package ws 提供最小可用的 WebSocket 服务端实现(仅文本/二进制帧),
// 避免为终端功能引入第三方依赖。
package ws

import (
	"bufio"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"strings"
	"time"
)

const 握手常量 = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

// Conn 是一个已升级的 WebSocket 连接。
type Conn struct {
	conn net.Conn
	r    *bufio.Reader
}

// Upgrade 校验并完成握手,返回可读写的连接。
func Upgrade(w http.ResponseWriter, r *http.Request) (*Conn, error) {
	if !strings.EqualFold(r.Header.Get("Upgrade"), "websocket") {
		return nil, errors.New("不是 WebSocket 请求")
	}
	key := r.Header.Get("Sec-WebSocket-Key")
	if key == "" {
		return nil, errors.New("缺少 Sec-WebSocket-Key")
	}
	if !strings.Contains(strings.ToLower(r.Header.Get("Connection")), "upgrade") {
		return nil, errors.New("缺少 Connection: Upgrade")
	}

	hj, ok := w.(http.Hijacker)
	if !ok {
		return nil, errors.New("服务器不支持连接劫持")
	}
	conn, brw, err := hj.Hijack()
	if err != nil {
		return nil, err
	}

	accept := 计算Accept(key)
	resp := "HTTP/1.1 101 Switching Protocols\r\n" +
		"Upgrade: websocket\r\n" +
		"Connection: Upgrade\r\n" +
		"Sec-WebSocket-Accept: " + accept + "\r\n\r\n"
	if _, err := conn.Write([]byte(resp)); err != nil {
		conn.Close()
		return nil, err
	}
	return &Conn{conn: conn, r: brw.Reader}, nil
}

func 计算Accept(key string) string {
	h := sha1.Sum([]byte(key + 握手常量))
	return base64.StdEncoding.EncodeToString(h[:])
}

// ReadMessage 读取一条完整消息(自动拼接分片),返回 opcode 与载荷。
func (c *Conn) ReadMessage() (byte, []byte, error) {
	var 消息 []byte
	var 首opcode byte
	for {
		op, payload, fin, err := c.readFrame()
		if err != nil {
			return 0, nil, err
		}
		switch op {
		case 0x8: // close
			c.WriteClose()
			return 0, nil, io.EOF
		case 0x9: // ping -> pong
			_ = c.WriteFrame(0xA, payload)
			continue
		case 0xA: // pong
			continue
		}
		if 首opcode == 0 {
			首opcode = op
		}
		消息 = append(消息, payload...)
		if fin {
			return 首opcode, 消息, nil
		}
	}
}

func (c *Conn) readFrame() (opcode byte, payload []byte, fin bool, err error) {
	头 := make([]byte, 2)
	if _, err = io.ReadFull(c.r, 头); err != nil {
		return
	}
	fin = 头[0]&0x80 != 0
	opcode = 头[0] & 0x0F
	masked := 头[1]&0x80 != 0
	长度 := int64(头[1] & 0x7F)

	switch 长度 {
	case 126:
		ext := make([]byte, 2)
		if _, err = io.ReadFull(c.r, ext); err != nil {
			return
		}
		长度 = int64(binary.BigEndian.Uint16(ext))
	case 127:
		ext := make([]byte, 8)
		if _, err = io.ReadFull(c.r, ext); err != nil {
			return
		}
		长度 = int64(binary.BigEndian.Uint64(ext))
	}
	if 长度 < 0 || 长度 > 8<<20 {
		err = fmt.Errorf("帧过大: %d", 长度)
		return
	}

	var mask [4]byte
	if masked {
		if _, err = io.ReadFull(c.r, mask[:]); err != nil {
			return
		}
	}
	payload = make([]byte, 长度)
	if _, err = io.ReadFull(c.r, payload); err != nil {
		return
	}
	if masked {
		for i := range payload {
			payload[i] ^= mask[i%4]
		}
	}
	return
}

// WriteFrame 写一帧(服务端不掩码)。
func (c *Conn) WriteFrame(opcode byte, payload []byte) error {
	var 头 []byte
	头 = append(头, 0x80|opcode)
	n := len(payload)
	switch {
	case n < 126:
		头 = append(头, byte(n))
	case n <= 0xFFFF:
		头 = append(头, 126, byte(n>>8), byte(n))
	default:
		头 = append(头, 127)
		ext := make([]byte, 8)
		binary.BigEndian.PutUint64(ext, uint64(n))
		头 = append(头, ext...)
	}
	if _, err := c.conn.Write(头); err != nil {
		return err
	}
	_, err := c.conn.Write(payload)
	return err
}

// WriteText 写一条文本消息。
func (c *Conn) WriteText(s string) error { return c.WriteFrame(0x1, []byte(s)) }

// WriteBinary 写一条二进制消息。
func (c *Conn) WriteBinary(b []byte) error { return c.WriteFrame(0x2, b) }

// WriteClose 发送关闭帧。
func (c *Conn) WriteClose() error { return c.WriteFrame(0x8, []byte{0x03, 0xE8}) }

// Close 关闭底层连接。
func (c *Conn) Close() error { return c.conn.Close() }

// SetReadDeadline 透传读超时。
func (c *Conn) SetReadDeadline(t time.Time) error { return c.conn.SetReadDeadline(t) }