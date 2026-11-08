package api_test

import (
	"bufio"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"dockerman/internal/api"
	"dockerman/internal/engine"
	"dockerman/internal/project"
	"dockerman/internal/store"
	"dockerman/internal/testengine"
)

func setup(t *testing.T) (*httptest.Server, *testengine.State) {
	t.Helper()
	state, engSrv := testengine.New()
	t.Cleanup(engSrv.Close)
	state.Seed()
	eng, err := engine.New(strings.Replace(engSrv.URL, "http://", "tcp://", 1))
	if err != nil { t.Fatal(err) }
	root := t.TempDir()
	// 预置一个含 compose 的项目目录,模拟宿主机映射的项目根目录。
	dir := filepath.Join(root, "demo")
	if err := os.MkdirAll(dir, 0o755); err != nil { t.Fatal(err) }
	if err := os.WriteFile(filepath.Join(dir, "docker-compose.yml"), []byte("services:\n  relay:\n    image: alpine:3.19\n  worker:\n    image: alpine:3.19\n"), 0o644); err != nil { t.Fatal(err) }
	pm, err := project.New(root)
	if err != nil { t.Fatal(err) }
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("初始化存储失败: %v", err)
	}
	apiSrv := httptest.NewServer((&api.Server{Engine: eng, Projects: pm, Store: st, DataDir: t.TempDir()}).Handler())
	t.Cleanup(apiSrv.Close)
	return apiSrv, state
}

func call(t *testing.T, srv *httptest.Server, method, path string, body any, out any) int {
	t.Helper()
	var r io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = strings.NewReader(string(b))
	}
	req, _ := http.NewRequest(method, srv.URL+path, r)
	if body != nil { req.Header.Set("Content-Type", "application/json") }
	resp, err := srv.Client().Do(req)
	if err != nil { t.Fatal(err) }
	defer resp.Body.Close()
	raw, _ := io.ReadAll(resp.Body)
	if out != nil {
		if err := json.Unmarshal(raw, out); err != nil {
			t.Fatalf("%s %s 返回体不是 JSON: %v / %s", method, path, err, string(raw))
		}
	}
	return resp.StatusCode
}

func TestHealthAndOverview(t *testing.T) {
	srv, _ := setup(t)
	var health map[string]any
	if c := call(t, srv, "GET", "/api/health", nil, &health); c != 200 || health["ok"] != true {
		t.Fatalf("健康检查失败: %d %v", c, health)
	}
	var ov map[string]any
	if c := call(t, srv, "GET", "/api/overview", nil, &ov); c != 200 { t.Fatalf("总览状态 %d", c) }
	if ov["containers"].(float64) != 2 || ov["running"].(float64) != 1 || ov["images"].(float64) != 2 {
		t.Fatalf("总览统计错误: %v", ov)
	}
}

func TestContainerLifecycle(t *testing.T) {
	srv, state := setup(t)
	var list []map[string]any
	if c := call(t, srv, "GET", "/api/containers", nil, &list); c != 200 || len(list) != 2 {
		t.Fatalf("容器列表失败: %d %v", c, list)
	}
	var detail map[string]any
	if c := call(t, srv, "GET", "/api/containers/c001", nil, &detail); c != 200 || detail["Name"] != "heart-rate-relay" {
		t.Fatalf("容器详情失败: %d %v", c, detail)
	}
	var logs map[string]string
	call(t, srv, "GET", "/api/containers/c001/logs", nil, &logs)
	if !strings.Contains(logs["logs"], "监听 8765 端口") { t.Fatalf("日志内容错误: %v", logs) }

	for _, action := range []string{"stop", "start", "restart", "pause", "unpause", "kill"} {
		var res map[string]string
		if c := call(t, srv, "POST", "/api/containers/c001/"+action, nil, &res); c != 200 {
			t.Fatalf("%s 操作失败: %d %v", action, c, res)
		}
	}
	var after []map[string]any
	call(t, srv, "GET", "/api/containers?all=true", nil, &after)
	states := map[string]bool{}
	for _, c := range after { states[c["State"].(string)] = true }
	if !states["exited"] { t.Fatalf("kill 后仍有未停止的容器: %v", after) }

	// 删除运行中的容器:c001 已被 kill,先重启再验证"不强制应失败、强制应成功"
	call(t, srv, "POST", "/api/containers/c001/start", nil, nil)
	if c := call(t, srv, "DELETE", "/api/containers/c001", nil, nil); c != 409 { t.Fatalf("非强制删除运行中容器应 409,得到 %d", c) }
	if c := call(t, srv, "DELETE", "/api/containers/c001?force=true", nil, nil); c != 200 { t.Fatalf("强制删除失败: %d", c) }
	_ = state
}

func TestContainerActionRejectsUnknown(t *testing.T) {
	srv, _ := setup(t)
	var res map[string]string
	if c := call(t, srv, "POST", "/api/containers/c001/ explode", nil, &res); c == 200 { t.Fatal("不应接受未知操作") }
	// 真正未知但路径合法的动作
	if c := call(t, srv, "POST", "/api/containers/c001/nuke", nil, &res); c == 200 { t.Fatal("nuke 应被拒绝") }
}

func TestImageOperations(t *testing.T) {
	srv, _ := setup(t)
	var images []map[string]any
	if c := call(t, srv, "GET", "/api/images", nil, &images); c != 200 || len(images) != 2 { t.Fatalf("镜像列表失败: %d %v", c, images) }

	var detail map[string]any
	if c := call(t, srv, "GET", "/api/images/sha256:img001", nil, &detail); c != 200 { t.Fatalf("镜像详情失败: %d", c) }

	var tagRes map[string]string
	if c := call(t, srv, "POST", "/api/images/sha256:img001/tag", map[string]string{"repo": "myregistry/heart", "tag": "v1"}, &tagRes); c != 200 {
		t.Fatalf("打标签失败: %d %v", c, tagRes)
	}
	call(t, srv, "GET", "/api/images", nil, &images)
	found := false
	for _, i := range images {
		for _, tag := range i["RepoTags"].([]any) { if tag == "myregistry/heart:v1" { found = true } }
	}
	if !found { t.Fatal("新标签未出现在镜像列表") }

	if c := call(t, srv, "DELETE", "/api/images/sha256:img002", nil, nil); c != 200 { t.Fatalf("删除镜像失败: %d", c) }
}

func TestPullImageStreamsProgress(t *testing.T) {
	srv, _ := setup(t)
	req, _ := http.NewRequest("POST", srv.URL+"/api/images/pull", strings.NewReader(`{"image":"mawjgit/heart-rate-share:latest"}`))
	req.Header.Set("Content-Type", "application/json")
	resp, err := srv.Client().Do(req)
	if err != nil { t.Fatal(err) }
	defer resp.Body.Close()
	if resp.StatusCode != 200 { t.Fatalf("拉取请求失败: %d", resp.StatusCode) }
	var lines []string
	sc := bufio.NewScanner(resp.Body)
	for sc.Scan() { lines = append(lines, sc.Text()) }
	if len(lines) < 5 { t.Fatalf("进度行数不足: %v", lines) }
	if !strings.Contains(strings.Join(lines, "\n"), "拉取完成") { t.Fatalf("缺少完成行: %v", lines) }
	var images []map[string]any
	call(t, srv, "GET", "/api/images", nil, &images)
	if len(images) != 3 { t.Fatalf("拉取后镜像数不对: %d", len(images)) }
}

func TestVolumesAndNetworks(t *testing.T) {
	srv, _ := setup(t)
	var volumes []map[string]any
	if c := call(t, srv, "GET", "/api/volumes", nil, &volumes); c != 200 || len(volumes) != 1 { t.Fatalf("卷列表失败: %d %v", c, volumes) }
	if c := call(t, srv, "DELETE", "/api/volumes/app-data", nil, nil); c != 200 { t.Fatalf("删除卷失败: %d", c) }
	var networks []map[string]any
	if c := call(t, srv, "GET", "/api/networks", nil, &networks); c != 200 || len(networks) != 1 { t.Fatalf("网络列表失败: %d %v", c, networks) }
	if c := call(t, srv, "DELETE", "/api/networks/net001", nil, nil); c != 200 { t.Fatalf("删除网络失败: %d", c) }
}

func TestProjectScanAndCRUD(t *testing.T) {
	srv, _ := setup(t)
	compose := "services:\n  relay:\n    image: mawjgit/heart-rate-share:latest\n    ports:\n      - \"8765:8765\"\n"

	// 目录扫描:预置的 demo 项目应被读出来,并解析出 2 个服务
	var list []map[string]any
	if c := call(t, srv, "GET", "/api/projects", nil, &list); c != 200 || len(list) != 1 {
		t.Fatalf("扫描项目失败: %d %v", c, list)
	}
	if list[0]["name"] != "demo" || list[0]["services"].(float64) != 2 {
		t.Fatalf("服务数解析错误: %v", list[0])
	}
	if list[0]["status"] != "部分运行" { t.Fatalf("有 1/2 容器运行时应为部分运行: %v", list[0]["status"]) }
	if list[0]["containers"].(float64) != 2 || list[0]["running"].(float64) != 1 {
		t.Fatalf("容器统计错误: %v", list[0])
	}

	// 读取 compose 原文
	var body map[string]string
	if c := call(t, srv, "GET", "/api/projects/demo/compose", nil, &body); c != 200 || !strings.Contains(body["compose"], "relay") {
		t.Fatalf("读取 compose 失败: %d %v", c, body)
	}

	// 新建项目:写目录 + compose
	var p map[string]any
	if c := call(t, srv, "POST", "/api/projects", map[string]string{"name": "heart", "compose": compose}, &p); c != 201 {
		t.Fatalf("创建项目失败: %d %v", c, p)
	}
	if c := call(t, srv, "POST", "/api/projects", map[string]string{"name": "heart", "compose": compose}, nil); c != 409 {
		t.Fatalf("重复项目应 409,得到 %d", c)
	}
	// 非法名称(目录穿越)
	for _, bad := range []string{"../evil", "a/b", ".hidden"} {
		if c := call(t, srv, "POST", "/api/projects", map[string]string{"name": bad, "compose": compose}, nil); c != 400 {
			t.Fatalf("非法名称 %q 应 400,得到 %d", bad, c)
		}
	}

	// 保存 compose 后再读回
	if c := call(t, srv, "PUT", "/api/projects/heart/compose", map[string]string{"compose": compose + "# 更新\n"}, nil); c != 200 {
		t.Fatalf("保存 compose 失败: %d", c)
	}
	call(t, srv, "GET", "/api/projects/heart/compose", nil, &body)
	if !strings.Contains(body["compose"], "# 更新") { t.Fatalf("保存未生效: %v", body) }

	// 删除项目(仅移除 compose 文件)
	if c := call(t, srv, "DELETE", "/api/projects/heart", nil, nil); c != 200 { t.Fatalf("删除项目失败: %d", c) }
	call(t, srv, "GET", "/api/projects", nil, &list)
	if len(list) != 1 { t.Fatalf("删除后应只剩 demo: %v", list) }
}

func TestSettings(t *testing.T) {
	srv, _ := setup(t)
	var s map[string]string
	if c := call(t, srv, "GET", "/api/settings", nil, &s); c != 200 || !strings.HasPrefix(s["engine"], "tcp://") {
		t.Fatalf("读取设置失败: %d %v", c, s)
	}
	var out map[string]string
	if c := call(t, srv, "PUT", "/api/settings", map[string]string{"engine": "tcp://127.0.0.1:1"}, &out); c != 502 {
		t.Fatalf("无效引擎应返回 502,得到 %d %v", c, out)
	}
	if c := call(t, srv, "PUT", "/api/settings", map[string]string{"engine": "ftp://x"}, &out); c != 400 {
		t.Fatalf("非法协议应返回 400,得到 %d %v", c, out)
	}
}

func TestNotFoundAndErrors(t *testing.T) {
	srv, _ := setup(t)
	var e map[string]string
	if c := call(t, srv, "GET", "/api/containers/nope", nil, &e); c != 404 { t.Fatalf("不存在的容器应 404,得到 %d %v", c, e) }
	if c := call(t, srv, "GET", "/api/projects/nope", nil, &e); c != 404 { t.Fatalf("不存在的项目应 404,得到 %d", c) }
	if c := call(t, srv, "POST", "/api/images/pull", map[string]string{"image": ""}, &e); c != 400 { t.Fatalf("空镜像名应 400,得到 %d", c) }
	if c := call(t, srv, "GET", "/api/nothing", nil, &e); c != 404 { t.Fatalf("未知接口应 404,得到 %d", c) }
}
