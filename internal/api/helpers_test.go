package api

import (
	"encoding/json"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestComposeArgsExplicit(t *testing.T) {
	args, err := composeArgs("/opt/stacks/demo", []string{"compose.yaml", "compose.override.yaml"}, "demo", []string{"web", ""}, "up", "-d")
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"compose", "-p", "demo", "--project-directory", "/opt/stacks/demo",
		"-f", "compose.yaml", "-f", "compose.override.yaml", "--profile", "web", "up", "-d"}
	if strings.Join(args, "\x00") != strings.Join(want, "\x00") {
		t.Fatalf("composeArgs = %q, want %q", args, want)
	}
}

func TestComposeArgsNoShellInjection(t *testing.T) {
	// 每个值都是独立 argv 元素：含 shell 元字符也只是普通参数，不会被解释成命令。
	args, err := composeArgs("/opt/stacks/demo; rm -rf /", []string{"compose.yaml"}, "", nil,
		"up", "-d", "$(id)", "; cat /etc/passwd")
	if err != nil {
		t.Fatal(err)
	}
	for _, a := range args {
		if a == "sh" || a == "-c" || a == "bash" {
			t.Fatalf("出现 shell 调用参数 %q", a)
		}
	}
	// project 为空时不加 -p，由 --project-directory 推断
	if args[1] == "-p" {
		t.Fatal("project 为空时不应带 -p")
	}
	for _, frag := range []string{"$(id)", "; cat /etc/passwd"} {
		found := false
		for _, a := range args {
			if a == frag {
				found = true
			}
		}
		if !found {
			t.Fatalf("注入文本应作为独立 argv 元素保留: %q", frag)
		}
	}
}

func TestComposeArgsRequiresSelection(t *testing.T) {
	if _, err := composeArgs("", []string{"compose.yaml"}, "", nil, "up"); err == nil {
		t.Fatal("abs 为空应报「未确认 Compose 文件组合」")
	}
	if _, err := composeArgs("/opt/stacks/demo", nil, "", nil, "up"); err == nil {
		t.Fatal("files 为空应报「未确认 Compose 文件组合」")
	}
}

func TestToBoolMapBothShapes(t *testing.T) {
	fromArray := toBoolMap([]any{"task", "cleanup", 42})
	if !fromArray["task"] || !fromArray["cleanup"] || len(fromArray) != 2 {
		t.Fatalf("数组形态 = %v", fromArray)
	}
	fromMap := toBoolMap(map[string]any{"task": true, "compose": false, "container": "yes"})
	if !fromMap["task"] || fromMap["compose"] || fromMap["container"] || len(fromMap) != 3 {
		t.Fatalf("对象形态 = %v", fromMap)
	}
	if got := toBoolMap(nil); len(got) != 0 {
		t.Fatalf("nil 应为空 map: %v", got)
	}
}

func TestParseCreated(t *testing.T) {
	want := time.Date(2026, 3, 10, 2, 7, 30, 0, time.UTC).Unix()
	if got := parseCreated("2026-03-10T02:07:30.123456789Z"); got != want {
		t.Fatalf("parseCreated(RFC3339Nano) = %d, want %d", got, want)
	}
	if got := parseCreated("2026-03-10T02:07:30Z"); got != want {
		t.Fatalf("parseCreated(RFC3339) = %d, want %d", got, want)
	}
	if got := parseCreated("1794510000"); got != 1794510000 {
		t.Fatalf("parseCreated(十进制) = %d", got)
	}
	for _, s := range []string{"", "not-a-time", "2026/03/10"} {
		if got := parseCreated(s); got != 0 {
			t.Fatalf("parseCreated(%q) = %d, want 0", s, got)
		}
	}
}

func TestDiskAndStatsMaps(t *testing.T) {
	nd := nullDisk()
	if nd["available"] != false {
		t.Fatal("nullDisk available 应为 false")
	}
	for _, k := range []string{"images_bytes", "containers_bytes", "volumes_bytes", "build_cache_bytes", "reclaimable_bytes"} {
		if nd[k] != nil {
			t.Fatalf("nullDisk %s 应为 nil, got %v", k, nd[k])
		}
	}
	dm := diskMap(true, 1, 2, 3, 4, 5, "note", "")
	if dm["images_bytes"] != int64(1) || dm["reclaimable_bytes"] != int64(5) || dm["note"] != "note" {
		t.Fatalf("diskMap = %v", dm)
	}

	cpu, mem, limit := 12.5, uint64(100), uint64(200)
	sm := statsMap(true, &cpu, &mem, &limit, 1, 2, 3, 4, "运行容器合计（非宿主机整体使用率）")
	if sm["available"] != true || sm["scope"] != "运行容器合计（非宿主机整体使用率）" {
		t.Fatalf("statsMap = %v", sm)
	}
	// 不可用值必须序列化成 null（前端声明 number|null），而不是虚构 0
	b, err := json.Marshal(statsMap(false, nil, nil, nil, 0, 0, 0, 0, "scope"))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"cpu_percent":null`) ||
		!strings.Contains(string(b), `"mem_bytes":null`) ||
		!strings.Contains(string(b), `"mem_limit":null`) ||
		!strings.Contains(string(b), `"available":false`) {
		t.Fatalf("不可用统计应含 null: %s", b)
	}
}

func TestDeref(t *testing.T) {
	if derefU(nil) != 0 || derefF(nil) != 0 {
		t.Fatal("deref(nil) 应为 0")
	}
	u, f := uint64(9), 1.5
	if derefU(&u) != 9 || derefF(&f) != 1.5 {
		t.Fatal("deref 值不对")
	}
}

func TestComposeOpArgs(t *testing.T) {
	cases := map[string][]string{
		"config":  {"config"},
		"up":      {"up", "-d"},
		"start":   {"start"},
		"stop":    {"stop"},
		"restart": {"restart"},
		"down":    {"down"},
		"clean":   {"down", "--rmi", "all", "--volumes", "--remove-orphans"},
		"ps":      {"ps"},
		"logs":    {"logs", "--no-color", "--tail", "200"},
	}
	for op, want := range cases {
		got, ok := composeOpArgs(op, 200)
		if !ok {
			t.Fatalf("composeOpArgs(%q) 应受支持", op)
		}
		if strings.Join(got, " ") != strings.Join(want, " ") {
			t.Errorf("composeOpArgs(%q) = %q，应为 %q", op, got, want)
		}
	}
	// 清理必须删卷、清孤儿、删镜像，但不能删项目目录
	clean, _ := composeOpArgs("clean", 0)
	if !slices.Contains(clean, "--rmi") || !slices.Contains(clean, "all") || slices.Contains(clean, "--volumes=false") {
		t.Errorf("clean 应删除镜像（--rmi all）并保留卷语义：%q", clean)
	}
	if slices.Contains(clean, "-v") && !slices.Contains(clean, "--volumes") {
		t.Errorf("clean 不应只用短参数 -v：%q", clean)
	}
	for _, op := range []string{"pull", "update", "bogus", ""} {
		if _, ok := composeOpArgs(op, 0); ok {
			t.Errorf("composeOpArgs(%q) 应为 false：pull/update 走额外流程", op)
		}
	}
}

func TestValidators(t *testing.T) {
	for _, op := range []string{"config", "up", "start", "stop", "restart", "pull", "update", "down", "clean", "ps", "logs"} {
		if !validComposeOp(op) {
			t.Errorf("validComposeOp(%q) 应为 true", op)
		}
	}
	for _, op := range []string{"", "down --volumes", "rm", "UP", "exec"} {
		if validComposeOp(op) {
			t.Errorf("validComposeOp(%q) 应为 false", op)
		}
	}
	if !validKind("compose_update") || !validKind("cleanup") || validKind("bogus") || validKind("") {
		t.Fatal("validKind 不符")
	}
	for _, n := range []string{"compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml",
		"compose.override.yaml", "docker-compose.override.yml", ".env", "prod.env"} {
		if !composeFile(n) {
			t.Errorf("composeFile(%q) 应为 true", n)
		}
	}
	for _, n := range []string{"../evil.yml", "notes.txt", "compose.yaml.bak", "Dockerfile"} {
		if composeFile(n) {
			t.Errorf("composeFile(%q) 应为 false", n)
		}
	}
}

func TestLineWriter(t *testing.T) {
	var got []string
	w := &lineWriter{emit: func(s string) { got = append(got, s) }}
	_, _ = w.Write([]byte("first\nsecond\r"))
	_, _ = w.Write([]byte("third")) // 最后不足一行，靠 flush 收尾
	w.flush()
	want := []string{"first", "second", "third"}
	if strings.Join(got, "\x00") != strings.Join(want, "\x00") {
		t.Fatalf("lineWriter = %q, want %q", got, want)
	}
}

func TestBoolIntParam(t *testing.T) {
	r := httptest.NewRequest("GET", "/?tail=200&reveal=true&force=0&x=abc", nil)
	if intParam(r, "tail", 50) != 200 || intParam(r, "missing", 7) != 7 || intParam(r, "x", 9) != 9 {
		t.Fatal("intParam 不符")
	}
	if !boolParam(r, "reveal") || boolParam(r, "force") || boolParam(r, "missing") {
		t.Fatal("boolParam 不符")
	}
}
