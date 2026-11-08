package main

import (
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// TestFlagsMatchDocumented 保证 Dockerfile / compose 里用的启动参数真实存在。
// 之前 Dockerfile 仍传 -data,而参数已改名为 -project-root,容器会启动失败;
// 这个测试就是防这一类回归。
func TestFlagsMatchDocumented(t *testing.T) {
	name := "dockerman"
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	bin := filepath.Join(t.TempDir(), name)
	build := exec.Command("go", "build", "-o", bin, ".")
	if out, err := build.CombinedOutput(); err != nil {
		t.Fatalf("构建失败: %v\n%s", err, out)
	}
	out, _ := exec.Command(bin, "-h").CombinedOutput()
	帮助 := string(out)
	if strings.TrimSpace(帮助) == "" {
		t.Fatalf("可执行文件 -h 无输出,可能未生成: %s", bin)
	}

	必须 := []string{"-addr", "-engine", "-web", "-project-root"}
	for _, f := range 必须 {
		if !strings.Contains(帮助, f) {
			t.Errorf("缺少启动参数 %s;当前帮助:\n%s", f, 帮助)
		}
	}
	// -data 已被 -project-root 取代,不应再出现
	if strings.Contains(帮助, "-data ") || strings.Contains(帮助, "-data\n") {
		t.Errorf("-data 参数应已移除,当前帮助:\n%s", 帮助)
	}
}