package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"testing"
)

// TestFlagsMatchDocumented 保证 Dockerfile 里写的启动参数真实存在。
// 曾经改过参数名却忘了同步 Dockerfile,导致镜像启动即失败;
// 这个测试直接拿 Dockerfile 的 CMD 和程序实际支持的参数做比对。
func TestFlagsMatchDocumented(t *testing.T) {
	name := "dockerman"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	bin := filepath.Join(t.TempDir(), name)
	if out, err := exec.Command("go", "build", "-o", bin, ".").CombinedOutput(); err != nil {
		t.Fatalf("构建失败: %v\n%s", err, out)
	}
	out, _ := exec.Command(bin, "-h").CombinedOutput()
	帮助 := string(out)
	if strings.TrimSpace(帮助) == "" {
		t.Fatalf("可执行文件 -h 无输出: %s", bin)
	}

	必须 := []string{"-addr", "-engine", "-web", "-project-root", "-data"}
	for _, f := range 必须 {
		if !strings.Contains(帮助, f) {
			t.Errorf("程序缺少启动参数 %s;当前帮助:\n%s", f, 帮助)
		}
	}

	// 解析仓库根目录 Dockerfile 的 CMD,逐个校验参数是否被程序接受
	df := filepath.Join("..", "..", "Dockerfile")
	raw, err := os.ReadFile(df)
	if err != nil {
		t.Skipf("读不到 Dockerfile,跳过 CMD 校验: %v", err)
	}
	m := regexp.MustCompile(`(?m)^CMD\s+(\[.*\])\s*$`).FindSubmatch(raw)
	if m == nil {
		t.Fatalf("Dockerfile 未找到 CMD 行")
	}
	for _, flagName := range regexp.MustCompile(`"(-\w[\w-]*)"`).FindAllStringSubmatch(string(m[1]), -1) {
		f := flagName[1]
		if !strings.Contains(帮助, f) {
			t.Errorf("Dockerfile CMD 使用了程序不认识的参数 %s;当前帮助:\n%s", f, 帮助)
		}
	}
}