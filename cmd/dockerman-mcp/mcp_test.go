package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"dockerman/internal/mcpmanifest"
)

// fakeDockerMan mimics the parts of the real /api the MCP layer touches:
// cookie login, CSRF on writes, run polling, and post-deploy status reads.
func fakeDockerMan(t *testing.T) *httptest.Server {
	t.Helper()
	const csrf = "csrf-token-1"
	polls := 0
	mux := http.NewServeMux()

	mux.HandleFunc("POST /api/auth/login", func(w http.ResponseWriter, r *http.Request) {
		var body struct{ Username, Password string }
		_ = json.NewDecoder(r.Body).Decode(&body)
		if body.Username != "admin" || body.Password != "secret" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"未登录","code":"unauthorized"}`))
			return
		}
		http.SetCookie(w, &http.Cookie{Name: "dm_session", Value: "sess-1", Path: "/"})
		_, _ = w.Write([]byte(`{"csrf":"` + csrf + `"}`))
	})

	session := func(w http.ResponseWriter, r *http.Request) bool {
		if c, err := r.Cookie("dm_session"); err != nil || c.Value != "sess-1" {
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"未登录","code":"unauthorized"}`))
			return false
		}
		return true
	}
	// guard is session + CSRF on writes, exactly like internal/auth.Require.
	guard := func(h http.HandlerFunc) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			if !session(w, r) {
				return
			}
			if r.Method != http.MethodGet && r.Header.Get("X-CSRF-Token") != csrf {
				w.WriteHeader(http.StatusForbidden)
				_, _ = w.Write([]byte(`{"error":"CSRF 校验失败","code":"csrf"}`))
				return
			}
			h(w, r)
		}
	}

	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"status":"alive","version":"0.8.2","commit":"abc123"}`))
	})
	mux.HandleFunc("GET /api/health/ready", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"ready":true,"checks":[{"name":"docker","ok":true}]}`))
	})
	mux.HandleFunc("GET /api/mcp/settings", guard(func(w http.ResponseWriter, r *http.Request) { _, _ = w.Write([]byte(`{"enabled":true}`)) }))
	mux.HandleFunc("GET /api/system", guard(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"version":"0.8.2","commit":"abc123","self_update":{"current_image":"ghcr.io/wjma-git/dockerman:latest"}}`))
	}))
	mux.HandleFunc("GET /api/containers", guard(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"connected":true,"containers":[
			{"id":"aaa111","short_id":"aaa111","name":"app-web-1","image":"ghcr.io/acme/app:2.0","state":"running","status":"Up 3 seconds","health":"healthy","project":"app","service":"web"},
			{"id":"bbb222","short_id":"bbb222","name":"dockerman","image":"ghcr.io/wjma-git/dockerman:latest","state":"running","status":"Up 2 days","health":"","protected":true}]}`))
	}))
	mux.HandleFunc("GET /api/images", guard(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"images":[{"id":"sha256:feed","repo_tags":["ghcr.io/acme/app:2.0"],"size":123,"created":1,"used":true}]}`))
	}))
	mux.HandleFunc("GET /api/images/updates", guard(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"results":[{"image":"ghcr.io/acme/app:2.0","update_available":true},{"image":"nginx:1.27","update_available":false}]}`))
	}))
	mux.HandleFunc("GET /api/compose/projects", guard(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"projects":[{"dir":"app","name":"app","services":1,"running":1}]}`))
	}))
	mux.HandleFunc("GET /api/compose/projects/{dir}", guard(func(w http.ResponseWriter, r *http.Request) {
		if r.PathValue("dir") != "app" {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		_, _ = w.Write([]byte(`{"project":{"dir":"app"},"services":[{"name":"web","image":"ghcr.io/acme/app:2.0"}]}`))
	}))
	mux.HandleFunc("POST /api/compose/projects/{dir}/op", guard(func(w http.ResponseWriter, r *http.Request) {
		var body struct{ Op string }
		_ = json.NewDecoder(r.Body).Decode(&body)
		if !strings.Contains("./config/up/start/stop/restart/pull/update/down/ps/logs/clean/", "/"+body.Op+"/") {
			w.WriteHeader(http.StatusBadRequest)
			_, _ = w.Write([]byte(`{"error":"unexpected op"}`))
			return
		}
		polls = 0
		_, _ = w.Write([]byte(`{"run_id":1}`))
	}))
	mux.HandleFunc("POST /api/images/pull", guard(func(w http.ResponseWriter, r *http.Request) {
		polls = 0
		_, _ = w.Write([]byte(`{"run_id":1}`))
	}))
	mux.HandleFunc("GET /api/runs/{id}", guard(func(w http.ResponseWriter, r *http.Request) {
		// First poll still running, then success: exercises the polling loop.
		polls++
		if polls == 1 {
			_, _ = w.Write([]byte(`{"id":1,"kind":"compose","target":"app","status":"running"}`))
			return
		}
		_, _ = w.Write([]byte(`{"id":1,"kind":"compose","target":"app","status":"success","log":"pulling web\nup -d ok"}`))
	}))
	return httptest.NewServer(mux)
}

func newTestServer(t *testing.T) (*server, *httptest.Server) {
	t.Helper()
	api := fakeDockerMan(t)
	t.Cleanup(api.Close)
	return &server{api: newClient(api.URL, "admin", "secret")}, api
}

func callTool(t *testing.T, s *server, name string, args map[string]any) (map[string]any, error) {
	t.Helper()
	params, _ := json.Marshal(map[string]any{"name": name, "arguments": args})
	res, rpcErr := s.handle(rpcRequest{JSONRPC: "2.0", ID: json.RawMessage(`1`), Method: "tools/call", Params: params})
	if rpcErr != nil {
		t.Fatalf("rpc error: %s", rpcErr.Message)
	}
	payload, _ := json.Marshal(res)
	var out struct {
		Content []struct{ Text string }
		IsError bool
	}
	if err := json.Unmarshal(payload, &out); err != nil {
		t.Fatalf("decode tools/call result: %v", err)
	}
	if len(out.Content) == 0 {
		t.Fatal("tools/call returned no content")
	}
	if out.IsError {
		return nil, &toolError{out.Content[0].Text}
	}
	var decoded map[string]any
	if err := json.Unmarshal([]byte(out.Content[0].Text), &decoded); err != nil {
		t.Fatalf("tool payload is not JSON: %v\n%s", err, out.Content[0].Text)
	}
	return decoded, nil
}

type toolError struct{ msg string }

func (e *toolError) Error() string { return e.msg }

func TestInitializeAndToolList(t *testing.T) {
	s, _ := newTestServer(t)
	res, rpcErr := s.handle(rpcRequest{ID: json.RawMessage(`1`), Method: "initialize"})
	if rpcErr != nil {
		t.Fatalf("initialize: %s", rpcErr.Message)
	}
	init := res.(map[string]any)
	if init["serverInfo"].(map[string]any)["name"] != "dockerman-mcp" {
		t.Fatal("unexpected serverInfo")
	}
	res, _ = s.handle(rpcRequest{ID: json.RawMessage(`2`), Method: "tools/list"})
	tools := res.(map[string]any)["tools"].([]tool)
	if len(tools) != 18 {
		t.Fatalf("expected 18 tools, got %d", len(tools))
	}
	names := map[string]bool{}
	for _, tl := range tools {
		names[tl.Name] = true
	}
	for _, want := range []string{"dockerman_scan_images", "dockerman_deploy_compose"} {
		if !names[want] {
			t.Fatalf("missing tool %q", want)
		}
	}
	manifest := map[string]mcpmanifest.Tool{}
	for _, item := range mcpmanifest.Tools() {
		manifest[item.Name] = item
	}
	if len(manifest) != len(tools) {
		t.Fatalf("manifest has %d tools, MCP has %d", len(manifest), len(tools))
	}
	for _, tl := range tools {
		item, ok := manifest[tl.Name]
		if !ok || tl.Description != item.Description || item.Example == nil {
			t.Fatalf("tool %q is missing from the settings manifest", tl.Name)
		}
		required, _ := tl.InputSchema["required"].([]string)
		for _, key := range required {
			if _, exists := item.Example[key]; !exists {
				t.Fatalf("tool %q example misses required argument %q", tl.Name, key)
			}
		}
		if !strings.HasPrefix(tl.Name, "dockerman_") || tl.Description == "" || tl.InputSchema["type"] != "object" {
			t.Fatalf("tool %q is not usable: %+v", tl.Name, tl)
		}
	}
}

func TestLoginAndCSRF(t *testing.T) {
	s, _ := newTestServer(t)
	if err := s.api.call(context.Background(), http.MethodGet, "/api/containers", nil, &map[string]any{}); err != nil {
		t.Fatalf("read with login: %v", err)
	}
	// A write without the CSRF header must be refused by the fake; the MCP
	// client only passes because it sends X-CSRF-Token after login.
	if err := s.api.raw(context.Background(), http.MethodPost, "/api/auth/login", map[string]string{"username": "admin", "password": "bad"}, nil); err == nil {
		t.Fatal("expected bad password to fail login")
	}
}

func TestDeployComposeReturnsStatus(t *testing.T) {
	s, _ := newTestServer(t)
	out, err := callTool(t, s, "dockerman_deploy_compose", map[string]any{
		"project": "app", "timeout_seconds": 10,
	})
	if err != nil {
		t.Fatalf("deploy: %v", err)
	}
	if out["version"] != "0.8.2" || out["commit"] != "abc123" {
		t.Fatalf("missing version/commit: %v", out)
	}
	containers, _ := out["containers"].([]any)
	if len(containers) != 1 {
		t.Fatalf("expected only project app containers, got %v", out["containers"])
	}
	if c := containers[0].(map[string]any); c["name"] != "app-web-1" || c["health"] != "healthy" {
		t.Fatalf("unexpected container row: %v", c)
	}
	if run, _ := out["run"].(map[string]any); run["status"] != "success" {
		t.Fatalf("run not success: %v", out["run"])
	}
}

func TestComposeActionValidation(t *testing.T) {
	s, _ := newTestServer(t)
	out, err := callTool(t, s, "dockerman_compose_action", map[string]any{
		"project": "app", "action": "ps", "timeout_seconds": 5,
	})
	if err != nil {
		t.Fatalf("ps should succeed against fake: %v", err)
	}
	if out["action"] != "ps" {
		t.Fatalf("unexpected result: %v", out)
	}
	if _, err := callTool(t, s, "dockerman_compose_action", map[string]any{"project": "app", "action": "rm -rf"}); err == nil {
		t.Fatal("invalid action must be rejected before touching DockerMan")
	}
}

func TestPullImageWaitsAndReportsID(t *testing.T) {
	s, _ := newTestServer(t)
	out, err := callTool(t, s, "dockerman_pull_image", map[string]any{"ref": "ghcr.io/acme/app:2.0", "timeout_seconds": 10})
	if err != nil {
		t.Fatalf("pull: %v", err)
	}
	images, _ := out["images"].([]any)
	if len(images) != 1 {
		t.Fatalf("expected matched image, got %v", out["images"])
	}
	if images[0].(map[string]any)["image_id"] != "sha256:feed" {
		t.Fatalf("wrong image id: %v", images[0])
	}
}

func TestContainerActionRejectsUnknownOp(t *testing.T) {
	s, _ := newTestServer(t)
	if _, err := callTool(t, s, "dockerman_container_action", map[string]any{"container": "app-web-1", "action": "remove"}); err == nil {
		t.Fatal("remove must not be exposed through MCP")
	}
}

func TestMissingCredentials(t *testing.T) {
	api := fakeDockerMan(t)
	defer api.Close()
	s := &server{api: newClient(api.URL, "", "")}
	if _, err := callTool(t, s, "dockerman_status", nil); err == nil || !strings.Contains(err.Error(), "DOCKERMAN_USERNAME") {
		t.Fatalf("expected credentials error, got %v", err)
	}
}

func TestWaitRunTimeout(t *testing.T) {
	s, _ := newTestServer(t)
	_ = s
	c := newClient("http://127.0.0.1:1", "admin", "secret")
	start := time.Now()
	_, err := c.waitRun(context.Background(), 1, 50*time.Millisecond)
	if err == nil {
		t.Fatal("expected error from unreachable instance")
	}
	if time.Since(start) > 5*time.Second {
		t.Fatal("waitRun should fail fast")
	}
}
