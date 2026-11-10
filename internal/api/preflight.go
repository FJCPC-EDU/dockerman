package api

import (
	"fmt"
	"net/http"
	"regexp"
	"strings"
)

// PreflightIssue 是预检发现的一条问题。
type PreflightIssue struct {
	Level   string `json:"level"` // error | warning | info
	Message string `json:"message"`
}

// PreflightResult 是预检汇总。
type PreflightResult struct {
	Valid    bool             `json:"valid"`
	Services int              `json:"services"`
	Images   []string         `json:"images"`
	Ports    []string         `json:"ports"`
	Issues   []PreflightIssue `json:"issues"`
	Summary  string           `json:"summary"`
}

var 端口行 = regexp.MustCompile(`^\s*-\s*["']?(\d+):(\d+)(?:/(tcp|udp))?["']?\s*$`)
var 变量引用 = regexp.MustCompile(`\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}`)
var 镜像行 = regexp.MustCompile(`^\s*image:\s*(.+?)\s*$`)
var 服务行 = regexp.MustCompile(`^\s{2,}([A-Za-z0-9_.-]+):\s*$`)

// preflightCompose 对 compose 文本做静态预检(不执行、不碰任何容器)。
func preflightCompose(content string) PreflightResult {
	out := PreflightResult{Images: []string{}, Ports: []string{}, Issues: []PreflightIssue{}}
	lines := strings.Split(content, "\n")

	服务区, 基准 := false, -1
	服务缩进 := -1
	端口计数 := map[string]int{}
	定义变量 := map[string]bool{}
	变量默认 := map[string]bool{}

	for _, raw := range lines {
		text := strings.TrimSpace(raw)
		if text == "" || strings.HasPrefix(text, "#") { continue }
		indent := len(raw) - len(strings.TrimLeft(raw, " "))

		// 捕获 ${VAR} 插值(无论有无默认值)
		for _, m := range 变量引用.FindAllStringSubmatch(text, -1) {
			定义变量[m[1]] = true
			if m[2] != "" { 变量默认[m[1]] = true }
		}

		if !服务区 {
			if text == "services:" || strings.HasPrefix(text, "services:") {
				服务区, 基准 = true, indent
			}
			continue
		}
		if indent <= 基准 { break }

		if m := 镜像行.FindStringSubmatch(raw); m != nil {
			img := strings.Trim(strings.Trim(m[1], `"'`), " ")
			if img != "" && !变量引用.MatchString(img) {
				out.Images = append(out.Images, img)
			}
		}
		if m := 端口行.FindStringSubmatch(raw); m != nil {
			主机 := m[1]
			out.Ports = append(out.Ports, 主机+":"+m[2]+"/"+m[3])
			端口计数[主机]++
		}
		if 服务行.MatchString(raw) && (服务缩进 < 0 || indent == 服务缩进) {
			// 服务名是 services 下第一层键;以其首次缩进为准,避免把 ports/environment 子键误算成服务
			if 服务缩进 < 0 { 服务缩进 = indent }
			if indent == 服务缩进 && !strings.Contains(text, " ") { out.Services++ }
		}
	}

	if strings.TrimSpace(content) == "" {
		out.Issues = append(out.Issues, PreflightIssue{"error", "compose 内容为空"})
	} else if !服务区 {
		out.Issues = append(out.Issues, PreflightIssue{"error", "未找到 services: 段落"})
	} else if out.Services == 0 {
		out.Issues = append(out.Issues, PreflightIssue{"error", "services 下没有定义任何服务"})
	}
	if 服务区 && out.Services > 0 && len(out.Images) == 0 {
		out.Issues = append(out.Issues, PreflightIssue{"warning", "没有解析到 image:,服务可能无法启动(或使用了 build)"})
	}
	for p, n := range 端口计数 {
		if n > 1 {
			out.Issues = append(out.Issues, PreflightIssue{"warning", fmt.Sprintf("宿主机端口 %s 被 %d 个服务重复映射,启动会冲突", p, n)})
		}
	}
	for v := range 定义变量 {
		if !变量默认[v] {
			out.Issues = append(out.Issues, PreflightIssue{"warning", fmt.Sprintf("变量 ${%s} 没有默认值,部署时需提供", v)})
		}
	}

	错误数 := 0
	for _, it := range out.Issues { if it.Level == "error" { 错误数++ } }
	out.Valid = 错误数 == 0
	if 错误数 > 0 {
		out.Summary = fmt.Sprintf("预检未通过:%d 个错误", 错误数)
	} else if len(out.Issues) > 0 {
		out.Summary = fmt.Sprintf("预检通过(含 %d 条提醒)", len(out.Issues))
	} else {
		out.Summary = "预检通过,未发现问题"
	}
	// 补默认协议
	for i, p := range out.Ports {
		if strings.HasSuffix(p, "/") { out.Ports[i] = p + "tcp" }
	}
	return out
}

// composePreflightHandler POST /api/compose/preflight
func (s *Server) composePreflightHandler(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Compose string `json:"compose"`
	}
	if err := decodeJSON(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, preflightCompose(req.Compose))
}