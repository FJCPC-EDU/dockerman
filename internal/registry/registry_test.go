package registry

import (
	"context"
	"testing"
)

func TestParse(t *testing.T) {
	cases := []struct{ in, reg, repo, tag string }{
		{"nginx", "registry-1.docker.io", "library/nginx", "latest"},
		{"nginx:1.25", "registry-1.docker.io", "library/nginx", "1.25"},
		{"mawjgit/heart-rate-share:latest", "registry-1.docker.io", "mawjgit/heart-rate-share", "latest"},
		{"ghcr.io/wjma-git/dockerman:latest", "ghcr.io", "wjma-git/dockerman", "latest"},
		{"localhost:5000/app:dev", "localhost:5000", "app", "dev"},
		{"registry.example.com:8443/a/b/c:v1", "registry.example.com:8443", "a/b/c", "v1"},
		{"docker.io/library/alpine:3.19", "registry-1.docker.io", "library/alpine", "3.19"},
	}
	for _, c := range cases {
		got, err := Parse(c.in)
		if err != nil {
			t.Errorf("%q 解析失败: %v", c.in, err)
			continue
		}
		if got.Registry != c.reg || got.Repo != c.repo || got.Tag != c.tag {
			t.Errorf("%q => %+v,想要 registry=%s repo=%s tag=%s", c.in, got, c.reg, c.repo, c.tag)
		}
	}
}

func TestParseRejectsDigest(t *testing.T) {
	if _, err := Parse("nginx@sha256:abc"); err == nil {
		t.Error("digest 引用应被拒绝")
	}
	if _, err := Parse(""); err == nil {
		t.Error("空字符串应被拒绝")
	}
}

func TestParseChallenge(t *testing.T) {
	realm, service := 解析挑战(`Bearer realm="https://auth.docker.io/token",service="registry.docker.io",scope="repository:library/nginx:pull"`)
	if realm != "https://auth.docker.io/token" {
		t.Errorf("realm 解析错误: %s", realm)
	}
	if service != "registry.docker.io" {
		t.Errorf("service 解析错误: %s", service)
	}
}

// 需要网络的用例,默认跳过(CI 没有外网时不应失败)
func TestRemoteDigestLive(t *testing.T) {
	if testing.Short() {
		t.Skip("跳过网络用例")
	}
	c := New(nil)
	d, err := c.RemoteDigest(context.Background(), "nginx:latest")
	if err != nil {
		t.Skipf("当前网络访问不到镜像仓库,跳过: %v", err)
	}
	if len(d) < 10 || d[:7] != "sha256:" {
		t.Errorf("返回的 digest 格式不对: %q", d)
	}
}
