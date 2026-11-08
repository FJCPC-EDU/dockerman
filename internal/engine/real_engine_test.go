package engine

import (
	"context"
	"os"
	"testing"
	"time"
)

// TestRealEngine 只在设置了 DOCKER_HOST 时运行,用于在真实 Docker 环境下验证客户端契约。
// 全程只读,不会创建或删除任何资源。
func TestRealEngine(t *testing.T) {
	host := os.Getenv("DOCKER_HOST")
	if host == "" {
		t.Skip("未设置 DOCKER_HOST,跳过真实引擎测试")
	}
	c, err := New(host)
	if err != nil {
		t.Fatalf("创建客户端失败: %v", err)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	v, err := c.Ping(ctx)
	if err != nil {
		t.Fatalf("连接真实引擎失败: %v", err)
	}
	if v.Version == "" {
		t.Fatal("引擎版本为空")
	}
	t.Logf("真实引擎: %s api=%s os=%s", v.Version, v.APIVersion, v.OS)

	if _, err := c.Info(ctx); err != nil {
		t.Fatalf("读取引擎信息失败: %v", err)
	}
	if _, err := c.ListContainers(ctx, true); err != nil {
		t.Fatalf("容器列表失败: %v", err)
	}
	if _, err := c.ListImages(ctx); err != nil {
		t.Fatalf("镜像列表失败: %v", err)
	}
	if _, err := c.ListVolumes(ctx); err != nil {
		t.Fatalf("卷列表失败: %v", err)
	}
	if _, err := c.ListNetworks(ctx); err != nil {
		t.Fatalf("网络列表失败: %v", err)
	}
}

// TestRealComposeLabels 验证真实引擎的 compose 项目标签读取路径(只读)。
func TestRealComposeLabels(t *testing.T) {
	host := os.Getenv("DOCKER_HOST")
	if host == "" {
		t.Skip("未设置 DOCKER_HOST,跳过真实引擎测试")
	}
	c, err := New(host)
	if err != nil { t.Fatal(err) }
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	containers, err := c.ListContainers(ctx, true)
	if err != nil { t.Fatal(err) }
	for _, ct := range containers {
		if p := ct.Labels["com.docker.compose.project"]; p != "" {
			t.Logf("compose 项目 %s 的容器: %s (state=%s)", p, ct.Name(), ct.State)
		}
	}
}