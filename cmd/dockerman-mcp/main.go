// dockerman-mcp：把 DockerMan 现有 /api 暴露成 MCP 工具（stdio 传输）。
// 只做薄封装：登录、CSRF、任务轮询、结果整理都在 DockerMan 自身业务逻辑之外。
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"strings"
)

const serverVersion = "1.0.0"

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type server struct {
	api *client
}

func main() {
	log.SetOutput(os.Stderr)
	log.SetFlags(0)
	base := strings.TrimSpace(os.Getenv("DOCKERMAN_URL"))
	if base == "" {
		base = "http://127.0.0.1:10001"
	}
	user := strings.TrimSpace(os.Getenv("DOCKERMAN_USERNAME"))
	pass := os.Getenv("DOCKERMAN_PASSWORD")
	if user == "" || pass == "" {
		log.Printf("dockerman-mcp：未设置 DOCKERMAN_USERNAME / DOCKERMAN_PASSWORD，工具调用会提示配置错误")
	}
	log.Printf("dockerman-mcp 已就绪，目标实例：%s（stdio，仅本机使用）", base)
	(&server{api: newClient(base, user, pass)}).serve(os.Stdin, os.Stdout)
}

// serve reads newline-delimited JSON-RPC (MCP stdio transport) until EOF.
// stdout carries protocol messages only; every log line goes to stderr.
func (s *server) serve(in io.Reader, out io.Writer) {
	reader := bufio.NewReaderSize(in, 64<<10)
	writer := bufio.NewWriter(out)
	enc := json.NewEncoder(writer)
	for {
		line, err := reader.ReadBytes('\n')
		if len(strings.TrimSpace(string(line))) == 0 {
			if err != nil {
				return
			}
			continue
		}
		var req rpcRequest
		if uerr := json.Unmarshal(line, &req); uerr != nil {
			_ = enc.Encode(rpcResponse{JSONRPC: "2.0", Error: &rpcError{Code: -32700, Message: "解析请求失败：" + uerr.Error()}})
			writer.Flush()
			continue
		}
		// Notifications (no id) never get a response.
		if len(req.ID) == 0 {
			if err != nil {
				return
			}
			continue
		}
		result, rpcErr := s.handle(req)
		resp := rpcResponse{JSONRPC: "2.0", ID: req.ID, Result: result}
		if rpcErr != nil {
			resp.Result = nil
			resp.Error = rpcErr
		}
		if encErr := enc.Encode(resp); encErr != nil {
			log.Printf("dockerman-mcp：写回响应失败：%v", encErr)
			return
		}
		writer.Flush()
		if err != nil {
			return
		}
	}
}

func (s *server) handle(req rpcRequest) (any, *rpcError) {
	ctx := context.Background()
	switch req.Method {
	case "initialize":
		protocol := "2025-06-18"
		var in struct {
			ProtocolVersion string `json:"protocolVersion"`
		}
		_ = json.Unmarshal(req.Params, &in)
		if in.ProtocolVersion != "" {
			protocol = in.ProtocolVersion // 按客户端声明的版本回应，兼容旧版 MCP 宿主
		}
		return map[string]any{
			"protocolVersion": protocol,
			"capabilities":    map[string]any{"tools": map[string]any{"listChanged": false}},
			"serverInfo":      map[string]any{"name": "dockerman-mcp", "version": serverVersion},
			"instructions":    "通过 DockerMan 现有 /api 管理一台 Linux Docker 宿主机：查容器/镜像/Compose 项目，拉镜像并更新 Compose 项目，重启容器，检查与执行 DockerMan 自更新。所有写操作与网页端共用同一把资源锁，不会与定时任务并发冲突。",
		}, nil
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		return map[string]any{"tools": toolList()}, nil
	case "resources/list":
		return map[string]any{"resources": []any{}}, nil
	case "prompts/list":
		return map[string]any{"prompts": []any{}}, nil
	case "tools/call":
		var in struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if err := json.Unmarshal(req.Params, &in); err != nil {
			return nil, &rpcError{Code: -32602, Message: "参数不是合法 JSON：" + err.Error()}
		}
		if in.Name == "" {
			return nil, &rpcError{Code: -32602, Message: "缺少工具名 name"}
		}
		result, err := s.callTool(ctx, in.Name, in.Arguments)
		if err != nil {
			return map[string]any{
				"content": []map[string]any{{"type": "text", "text": "调用失败：" + err.Error()}},
				"isError": true,
			}, nil
		}
		text, err := json.MarshalIndent(result, "", "  ")
		if err != nil {
			return nil, &rpcError{Code: -32603, Message: fmt.Sprintf("结果序列化失败：%v", err)}
		}
		return map[string]any{
			"content": []map[string]any{{"type": "text", "text": string(text)}},
			"isError": false,
		}, nil
	default:
		return nil, &rpcError{Code: -32601, Message: "不支持的方法：" + req.Method}
	}
}