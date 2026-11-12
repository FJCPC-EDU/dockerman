package api

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gopkg.in/yaml.v3"
)

func repoRoot(t *testing.T) string {
	t.Helper()
	// internal/api -> ../.. 即仓库根（go test 的 cwd 是包目录）
	p, err := filepath.Abs(filepath.Join("..", ".."))
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func readRoot(t *testing.T, name string) string {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(repoRoot(t), name))
	if err != nil {
		t.Fatalf("读取 %s: %v", name, err)
	}
	return string(b)
}

// TestComposeDeployContract 用 yaml.v3 静态校验部署基准（等价无 Docker 时的 compose config 结构检查）。
func TestComposeDeployContract(t *testing.T) {
	var doc struct {
		Services map[string]struct {
			Image       string   `yaml:"image"`
			Build       string   `yaml:"build"`
			Ports       []string `yaml:"ports"`
			Volumes     []string `yaml:"volumes"`
			Environment any      `yaml:"environment"`
			HealthCheck struct {
				Test []string `yaml:"test"`
			} `yaml:"healthcheck"`
		} `yaml:"services"`
		Volumes any `yaml:"volumes"`
	}
	if err := yaml.Unmarshal([]byte(readRoot(t, "compose.yaml")), &doc); err != nil {
		t.Fatalf("compose.yaml 不是合法 YAML: %v", err)
	}
	svc, ok := doc.Services["dockerman"]
	if !ok {
		t.Fatal("缺少 dockerman 服务")
	}
	if doc.Volumes != nil {
		t.Fatal("compose.yaml 不应声明命名卷（提示词基准用 ./data:/data bind 挂载）")
	}
	if svc.Environment != nil {
		t.Fatal("compose.yaml 不应设置 environment（全部走程序默认值）")
	}
	want := map[string]bool{
		"10001:10001":                           false,
		"/var/run/docker.sock:/var/run/docker.sock": false,
		"/opt/stacks:/opt/stacks":               false, // 宿主机与容器内同路径
		"./data:/data":                          false,
	}
	for _, v := range svc.Volumes {
		if _, ok := want[v]; ok {
			want[v] = true
		}
	}
	for _, p := range svc.Ports {
		if p == "10001:10001" {
			want["10001:10001"] = true
		}
	}
	for k, found := range want {
		if !found {
			t.Errorf("compose.yaml 缺少基准项 %q（实际 ports=%v volumes=%v）", k, svc.Ports, svc.Volumes)
		}
	}
	if !strings.Contains(strings.Join(svc.HealthCheck.Test, " "), "/api/health") {
		t.Error("healthcheck 应命中 /api/health（只判断应用存活）")
	}
	// 不得出现 --volumes / --remove-orphans / privileged 之类越权项
	raw := readRoot(t, "compose.yaml")
	for _, bad := range []string{"--volumes", "--remove-orphans", "privileged:", "network_mode: host"} {
		if strings.Contains(raw, bad) {
			t.Errorf("compose.yaml 不应包含 %q", bad)
		}
	}
}

// TestDockerfileMultiStage 校验三阶段构建与运行时能力（无 Node、含三个 CLI 插件、go:embed 产物）。
func TestDockerfileMultiStage(t *testing.T) {
	d := readRoot(t, "Dockerfile")
	checks := []string{
		"FROM node:20-alpine AS web-builder",
		"npm run build",
		"FROM golang:1.23-alpine AS go-builder",
		"CGO_ENABLED=0 GOOS=linux go build",
		"-o /out/dockerman .",
		"COPY --from=web-builder /src/internal/frontend/dist ./internal/frontend/dist",
		"FROM alpine:3.20 AS runtime",
		"docker-cli-compose",
		"docker-cli-buildx",
		"EXPOSE 10001",
		"HEALTHCHECK",
		`ENTRYPOINT ["/usr/local/bin/dockerman"]`,
	}
	for _, c := range checks {
		if !strings.Contains(d, c) {
			t.Errorf("Dockerfile 缺少 %q", c)
		}
	}
	if strings.Contains(d, "FROM node") && strings.Count(d, "FROM node") != 1 {
		t.Error("Node 只应出现在构建阶段")
	}
	// 运行时阶段不得再出现 node/npm
	runtimePart := d[strings.Index(d, "FROM alpine:3.20 AS runtime"):]
	for _, bad := range []string{"npm ", "node ", "FROM node"} {
		if strings.Contains(runtimePart, bad) {
			t.Errorf("运行时阶段不应包含 %q", bad)
		}
	}
}

// TestDockerignoreKeepsEmbeddedFrontend 保证 go:embed all:dist 所需目录没被排除。
func TestDockerignoreKeepsEmbeddedFrontend(t *testing.T) {
	di := readRoot(t, ".dockerignore")
	for _, bad := range []string{"internal/frontend", "internal/frontend/dist"} {
		for _, line := range strings.Split(di, "\n") {
			line = strings.TrimSpace(line)
			if line == bad || line == bad+"/" {
				t.Errorf(".dockerignore 不应排除 %q", bad)
			}
		}
	}
	for _, must := range []string{".toolchain", "web/node_modules", "data/"} {
		if !strings.Contains(di, must) {
			t.Errorf(".dockerignore 应排除 %q", must)
		}
	}
}
