package compose

import (
	"strings"
	"testing"
)

func TestValidateYAML(t *testing.T) {
	if err := validateYAML([]byte("services:\n  web:\n    image: nginx")); err != nil {
		t.Fatalf("合法 compose 被拒绝: %v", err)
	}
	cases := []struct {
		name string
		in   string
		want string
	}{
		{"空文件", "", "文件为空"},
		{"顶层非映射-标量", "just a string", "顶层必须是映射"},
		{"顶层非映射-序列", "- a\n- b", "顶层必须是映射"},
		{"缺 services", "version: \"3\"\n", "缺少 services"},
		{"services 非映射", "services: [web, db]\n", "services 必须是映射"},
		{"services 为标量", "services: nope\n", "services 必须是映射"},
		{"service 项非映射", "services:\n  web: nginx\n", "服务"},
		{"语法错误", "services: [\n", ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := validateYAML([]byte(c.in))
			if err == nil {
				t.Fatalf("应被拒绝，却返回 nil")
			}
			if c.want != "" && !strings.Contains(err.Error(), c.want) {
				t.Errorf("err = %q, want 含 %q", err.Error(), c.want)
			}
		})
	}
}

func TestValidateContentEnv(t *testing.T) {
	good := []string{
		"KEY=VALUE\n",
		"# comment\n\nKEY=VALUE\nANOTHER=1\n",
		"PASSWORD=abc123\n",
		"EMPTY=\n",
	}
	for _, s := range good {
		if err := ValidateContent(".env", []byte(s)); err != nil {
			t.Errorf("ValidateContent(.env, %q) = %v", s, err)
		}
		if err := ValidateContent("app.env", []byte(s)); err != nil {
			t.Errorf("ValidateContent(app.env, %q) = %v", s, err)
		}
	}
	bad := []string{
		"NO_EQUALS_HERE\n",
		"KEY=VALUE\nBROKEN LINE\n",
		"# ok\n  \nBROKEN\n",
	}
	for _, s := range bad {
		if err := ValidateContent(".env", []byte(s)); err == nil || !strings.Contains(err.Error(), "KEY=VALUE") {
			t.Errorf("ValidateContent(.env, %q) = %v, want KEY=VALUE 报错", s, err)
		}
	}
	// 非 .env 走 YAML 校验
	if err := ValidateContent("compose.yaml", []byte("services:\n  web:\n    image: nginx")); err != nil {
		t.Errorf("compose.yaml 合法内容被拒绝: %v", err)
	}
	if err := ValidateContent("compose.yaml", []byte("nope")); err == nil {
		t.Error("compose.yaml 非法内容应报错")
	}
}
