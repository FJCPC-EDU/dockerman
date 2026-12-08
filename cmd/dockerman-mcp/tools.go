package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strconv"
	"strings"
	"time"
)

type tool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
}

func schema(props map[string]any, required ...string) map[string]any {
	out := map[string]any{"type": "object", "properties": props}
	if len(required) > 0 {
		out["required"] = required
	}
	return out
}
func strProp(desc string) map[string]any {
	return map[string]any{"type": "string", "description": desc}
}
func boolProp(desc string) map[string]any {
	return map[string]any{"type": "boolean", "description": desc}
}
func intProp(desc string, def int) map[string]any {
	return map[string]any{"type": "integer", "description": desc, "default": def}
}
func enumProp(desc string, values ...string) map[string]any {
	return map[string]any{"type": "string", "description": desc, "enum": values}
}

func strArg(args map[string]any, key string) string {
	v, _ := args[key].(string)
	return strings.TrimSpace(v)
}
func boolArg(args map[string]any, key string, def bool) bool {
	if v, ok := args[key].(bool); ok {
		return v
	}
	return def
}
func intArg(args map[string]any, key string, def, min, max int) int {
	v, ok := args[key].(float64)
	if !ok {
		return def
	}
	n := int(v)
	if n < min {
		return min
	}
	if n > max {
		return max
	}
	return n
}

func toolList() []tool {
	tools := []tool{
		{
			Name:        "dockerman_status",
			Description: "查看 DockerMan 实例状态：版本、提交、Docker 是否就绪、自身更新能力。无需参数，适合每次部署前后调用。",
			InputSchema: schema(map[string]any{}),
		},
		{
			Name:        "dockerman_list_containers",
			Description: "列出宿主机容器（名称、镜像、状态、健康、Compose 项目）。",
			InputSchema: schema(map[string]any{
				"project":      strProp("只返回该 Compose 项目的容器"),
				"running_only": boolProp("只看运行中的容器"),
			}),
		},
		{
			Name:        "dockerman_container_detail",
			Description: "查看单个容器详情：状态、健康、挂载、端口、重启策略、Compose 归属。",
			InputSchema: schema(map[string]any{
				"container": strProp("容器名或容器 ID"),
			}, "container"),
		},
		{
			Name:        "dockerman_container_action",
			Description: "启动 / 停止 / 重启容器，返回执行后的真实状态与健康。删除容器请让用户在网页确认，此工具不做删除。",
			InputSchema: schema(map[string]any{
				"container": strProp("容器名或容器 ID"),
				"action":    enumProp("要执行的操作", "start", "stop", "restart"),
			}, "container", "action"),
		},
		{
			Name:        "dockerman_container_logs",
			Description: "读取容器最近日志行。",
			InputSchema: schema(map[string]any{"container": strProp("容器 ID 或名称"), "tail": intProp("日志行数", 200)}, "container"),
		},
		{
			Name:        "dockerman_container_stats",
			Description: "读取容器 CPU、内存、网络和 I/O 统计。",
			InputSchema: schema(map[string]any{"container": strProp("容器 ID 或名称")}, "container"),
		},
		{
			Name:        "dockerman_container_exec",
			Description: "在容器内执行命令并返回输出（DockerMan 受保护容器沿用服务端保护规则）。",
			InputSchema: schema(map[string]any{"container": strProp("容器 ID 或名称"), "command": strProp("容器内命令"), "timeout_seconds": intProp("超时秒数", 60)}, "container", "command"),
		},
		{
			Name:        "dockerman_list_images",
			Description: "列出本地镜像（引用、镜像 ID、大小、是否被容器使用）。",
			InputSchema: schema(map[string]any{
				"dangling_only": boolProp("只返回无标签的悬空镜像"),
			}),
		},
		{
			Name:        "dockerman_image_updates",
			Description: "查询镜像远程更新检查结果（不触发拉取或部署）。",
			InputSchema: schema(map[string]any{
				"only_updates": boolProp("默认 true，只返回检测到有更新的镜像"),
			}),
		},
		{
			Name:        "dockerman_scan_images",
			Description: "立刻跑一轮镜像更新检查（不拉取、不部署），等扫描结束后返回完整结果。用于验收「某镜像是否被误报有更新」。",
			InputSchema: schema(map[string]any{
				"timeout_seconds": intProp("等待扫描结束的最长秒数", 600),
			}),
		},
		{
			Name:        "dockerman_pull_image",
			Description: "拉取指定镜像（含 ghcr.io 等私有源，走 DockerMan 现有拉取逻辑与镜像源设置），默认等待拉取结束并返回镜像 ID 与日志摘要。",
			InputSchema: schema(map[string]any{
				"ref":             strProp("完整镜像引用，例如 ghcr.io/owner/app:latest 或 nginx:1.27"),
				"wait":            boolProp("默认 true：等待拉取完成；false 时只返回 run_id，用 dockerman_get_run 查询进度"),
				"timeout_seconds": intProp("等待拉取的最长秒数", 600),
			}, "ref"),
		},
		{
			Name:        "dockerman_create_compose_project",
			Description: "在 Compose 根目录新建项目并写入 docker-compose.yml。",
			InputSchema: schema(map[string]any{"name": strProp("项目目录名"), "content": strProp("Compose YAML；空字符串创建默认 nginx 模板")}, "name"),
		},
		{
			Name:        "dockerman_list_compose_projects",
			Description: "列出 Compose 项目（目录名、文件组合、服务数、运行状态）。项目名即目录名，部署时用它。",
			InputSchema: schema(map[string]any{}),
		},
		{
			Name:        "dockerman_deploy_compose",
			Description: "更新并部署一个 Compose 项目：复用 DockerMan 的「先 pull 再 up -d」流程（不 down、不删卷），等待完成后返回运行状态、每个服务的镜像与镜像 ID、健康检查。这就是“用新镜像更新服务”的工具。",
			InputSchema: schema(map[string]any{
				"project":         strProp("Compose 项目目录名，先用 dockerman_list_compose_projects 确认"),
				"wait":            boolProp("默认 true：等待部署完成并回收结果"),
				"timeout_seconds": intProp("等待部署的最长秒数", 900),
			}, "project"),
		},
		{
			Name:        "dockerman_compose_action",
			Description: "对 Compose 项目执行其他操作：up（部署不拉取）、start/stop/restart、pull（只拉取）、down（保留卷）、ps/logs/config；clean/delete 必须显式传 confirm=true。",
			InputSchema: schema(map[string]any{
				"project":         strProp("Compose 项目目录名"),
				"action":          enumProp("要执行的操作", "up", "start", "stop", "restart", "pull", "down", "clean", "delete", "ps", "logs", "config"),
				"confirm":         boolProp("执行 clean/delete 时必须显式 true；会删除项目数据"),
				"tail":            intProp("logs 的尾部行数", 200),
				"timeout_seconds": intProp("等待执行的最长秒数", 600),
			}, "project", "action"),
		},
		{
			Name:        "dockerman_get_run",
			Description: "查询一次 DockerMan 执行记录（部署/拉取/定时任务）的状态与日志尾部。",
			InputSchema: schema(map[string]any{
				"run_id":          map[string]any{"type": "integer", "description": "执行记录 ID，来自部署/拉取工具的返回"},
				"wait":            boolProp("默认 true：等待它结束；false 时只取当前快照"),
				"timeout_seconds": intProp("等待的最长秒数", 600),
			}, "run_id"),
		},
		{
			Name:        "dockerman_check_self_update",
			Description: "检查 DockerMan 自身是否有新镜像（只读注册表元数据，不拉取、不重建容器）。image 留空则检查当前运行镜像对应的引用。",
			InputSchema: schema(map[string]any{
				"image": strProp("要检查的 DockerMan 镜像引用，留空用当前运行镜像"),
			}),
		},
		{
			Name:        "dockerman_apply_self_update",
			Description: "确认并执行 DockerMan 自身更新：服务端会再次检查，只替换 DockerMan 自己的容器，其他容器不动。DockerMan 会短暂重启，本工具会等待它恢复并回读新版本与提交。",
			InputSchema: schema(map[string]any{
				"image":           strProp("目标镜像引用，留空用当前运行镜像"),
				"timeout_seconds": intProp("等待服务恢复的最长秒数", 180),
			}),
		},
	}
	return tools
}

type containerRow struct {
	ID        string `json:"id"`
	ShortID   string `json:"short_id"`
	Name      string `json:"name"`
	Image     string `json:"image"`
	ImageID   string `json:"image_id"`
	State     string `json:"state"`
	Status    string `json:"status"`
	Health    string `json:"health"`
	Created   int64  `json:"created"`
	Project   string `json:"project"`
	Service   string `json:"service"`
	Protected bool   `json:"protected"`
}

func (s *server) containers(ctx context.Context) ([]containerRow, bool, string, error) {
	var out struct {
		Connected  bool           `json:"connected"`
		Error      string         `json:"error"`
		Containers []containerRow `json:"containers"`
	}
	if err := s.api.call(ctx, http.MethodGet, "/api/containers", nil, &out); err != nil {
		return nil, false, "", err
	}
	sort.Slice(out.Containers, func(i, j int) bool { return out.Containers[i].Name < out.Containers[j].Name })
	return out.Containers, out.Connected, out.Error, nil
}

func runSummary(r run) map[string]any {
	lines := 0
	if r.Log != "" {
		lines = len(strings.Split(strings.TrimRight(r.Log, "\n"), "\n"))
	}
	return map[string]any{
		"run_id": r.ID, "kind": r.Kind, "target": r.Target, "status": r.Status,
		"error": r.Error, "started": r.Started, "finished": r.Finished,
		"log_lines": lines, "log_tail": lastLines(r.Log, 25),
	}
}

func (s *server) startComposeOp(ctx context.Context, project, op string, tail int, confirm bool) (int64, error) {
	body := map[string]any{"op": op, "confirm": confirm}
	if tail > 0 {
		body["tail"] = tail
	}
	var out struct {
		RunID int64 `json:"run_id"`
	}
	if err := s.api.call(ctx, http.MethodPost, "/api/compose/projects/"+url.PathEscape(project)+"/op", body, &out); err != nil {
		return 0, err
	}
	if out.RunID == 0 {
		return 0, errors.New("DockerMan 未返回 run_id，操作可能未启动")
	}
	return out.RunID, nil
}

func (s *server) selfUpdateImage(ctx context.Context, image string) (string, error) {
	if image != "" {
		return image, nil
	}
	var sys struct {
		SelfUpdate struct {
			CurrentImage string `json:"current_image"`
			Available    bool   `json:"available"`
			Reason       string `json:"reason"`
		} `json:"self_update"`
	}
	if err := s.api.call(ctx, http.MethodGet, "/api/system", nil, &sys); err != nil {
		return "", err
	}
	if sys.SelfUpdate.CurrentImage == "" {
		return "", fmt.Errorf("当前实例未报告运行镜像引用：%s（请显式传 image 参数）", sys.SelfUpdate.Reason)
	}
	return sys.SelfUpdate.CurrentImage, nil
}

// registryBody adds private-registry credentials only from the environment,
// never from tool arguments, so they stay out of prompts and logs.
func registryBody(body map[string]any) {
	if u := strings.TrimSpace(os.Getenv("DOCKERMAN_REGISTRY_USERNAME")); u != "" {
		body["registry_username"] = u
		body["registry_password"] = os.Getenv("DOCKERMAN_REGISTRY_PASSWORD")
	}
}

func (s *server) callTool(ctx context.Context, name string, args map[string]any) (any, error) {
	if name != "dockerman_status" {
		var settings struct {
			Enabled bool `json:"enabled"`
		}
		if err := s.api.call(ctx, http.MethodGet, "/api/mcp/settings", nil, &settings); err != nil {
			return nil, err
		}
		if !settings.Enabled {
			return nil, errors.New("DockerMan MCP 已在面板设置中停用")
		}
	}
	switch name {
	case "dockerman_status":
		var health, ready, system map[string]any
		if err := s.api.call(ctx, http.MethodGet, "/api/health", nil, &health); err != nil {
			return nil, err
		}
		if err := s.api.call(ctx, http.MethodGet, "/api/health/ready", nil, &ready); err != nil {
			return nil, err
		}
		if err := s.api.call(ctx, http.MethodGet, "/api/system", nil, &system); err != nil {
			return nil, err
		}
		return map[string]any{"health": health, "ready": ready, "system": system}, nil

	case "dockerman_list_containers":
		rows, connected, errText, err := s.containers(ctx)
		if err != nil {
			return nil, err
		}
		project, runningOnly := strArg(args, "project"), boolArg(args, "running_only", false)
		kept := rows[:0]
		for _, row := range rows {
			if project != "" && row.Project != project {
				continue
			}
			if runningOnly && row.State != "running" {
				continue
			}
			kept = append(kept, row)
		}
		return map[string]any{"connected": connected, "error": errText, "count": len(kept), "containers": kept}, nil

	case "dockerman_container_detail":
		id := strArg(args, "container")
		if id == "" {
			return nil, errors.New("缺少 container 参数")
		}
		var out map[string]any
		if err := s.api.call(ctx, http.MethodGet, "/api/containers/"+url.PathEscape(id), nil, &out); err != nil {
			return nil, err
		}
		return out, nil

	case "dockerman_container_action":
		id, action := strArg(args, "container"), strArg(args, "action")
		if id == "" {
			return nil, errors.New("缺少 container 参数")
		}
		switch action {
		case "start", "stop", "restart":
		default:
			return nil, fmt.Errorf("action 只能是 start/stop/restart，收到 %q", action)
		}
		var out struct {
			OK    bool   `json:"ok"`
			Error string `json:"error"`
		}
		if err := s.api.call(ctx, http.MethodPost, "/api/containers/"+url.PathEscape(id)+"/op", map[string]any{"op": action}, &out); err != nil {
			return nil, err
		}
		if !out.OK {
			return nil, fmt.Errorf("容器 %s %s 失败：%s", id, action, out.Error)
		}
		rows, _, _, err := s.containers(ctx)
		if err != nil {
			return map[string]any{"ok": true, "action": action}, nil
		}
		for _, row := range rows {
			if row.ID == id || row.ShortID == id || row.Name == id {
				return map[string]any{"ok": true, "action": action, "container": row}, nil
			}
		}
		return map[string]any{"ok": true, "action": action, "note": "容器已执行操作，但列表里未找到它（可能已退出或被移除）"}, nil

	case "dockerman_container_logs":
		id := strArg(args, "container")
		if id == "" {
			return nil, errors.New("缺少 container 参数")
		}
		var out map[string]any
		if err := s.api.call(ctx, http.MethodGet, "/api/containers/"+url.PathEscape(id)+"/logs?tail="+strconv.Itoa(intArg(args, "tail", 200, 1, 2000)), nil, &out); err != nil {
			return nil, err
		}
		return out, nil
	case "dockerman_container_stats":
		id := strArg(args, "container")
		if id == "" {
			return nil, errors.New("缺少 container 参数")
		}
		var out map[string]any
		if err := s.api.call(ctx, http.MethodGet, "/api/containers/"+url.PathEscape(id)+"/stats", nil, &out); err != nil {
			return nil, err
		}
		return out, nil
	case "dockerman_container_exec":
		id, command := strArg(args, "container"), strArg(args, "command")
		if id == "" || command == "" {
			return nil, errors.New("缺少 container 或 command 参数")
		}
		var out map[string]any
		body := map[string]any{"command": command, "timeout_seconds": intArg(args, "timeout_seconds", 60, 1, 900)}
		if err := s.api.call(ctx, http.MethodPost, "/api/containers/"+url.PathEscape(id)+"/exec", body, &out); err != nil {
			return nil, err
		}
		return out, nil

	case "dockerman_list_images":
		var out map[string]any
		if err := s.api.call(ctx, http.MethodGet, "/api/images", nil, &out); err != nil {
			return nil, err
		}
		if !boolArg(args, "dangling_only", false) {
			return out, nil
		}
		images, _ := out["images"].([]any)
		kept := []any{}
		for _, raw := range images {
			img, _ := raw.(map[string]any)
			if dangling, _ := img["dangling"].(bool); dangling {
				kept = append(kept, raw)
			}
		}
		out["images"] = kept
		out["count"] = len(kept)
		return out, nil

	case "dockerman_image_updates":
		var out map[string]any
		if err := s.api.call(ctx, http.MethodGet, "/api/images/updates", nil, &out); err != nil {
			return nil, err
		}
		if !boolArg(args, "only_updates", true) {
			return out, nil
		}
		results, _ := out["results"].([]any)
		kept := []any{}
		for _, raw := range results {
			item, _ := raw.(map[string]any)
			if available, _ := item["update_available"].(bool); available {
				kept = append(kept, raw)
			}
		}
		out["results"] = kept
		return out, nil

	case "dockerman_scan_images":
		var start struct {
			RunID int64 `json:"run_id"`
		}
		if err := s.api.call(ctx, http.MethodPost, "/api/images/scan", nil, &start); err != nil {
			return nil, err
		}
		if start.RunID == 0 {
			return nil, errors.New("DockerMan 未返回 run_id")
		}
		r, err := s.api.waitRun(ctx, start.RunID, time.Duration(intArg(args, "timeout_seconds", 600, 5, 3600))*time.Second)
		if err != nil {
			return map[string]any{"run": runSummary(r)}, err
		}
		var out map[string]any
		if err := s.api.call(ctx, http.MethodGet, "/api/images/updates", nil, &out); err != nil {
			return nil, err
		}
		out["run"] = runSummary(r)
		return out, nil

	case "dockerman_pull_image":
		ref := strArg(args, "ref")
		if ref == "" {
			return nil, errors.New("缺少 ref 参数（完整镜像引用）")
		}
		var out struct {
			RunID int64 `json:"run_id"`
		}
		if err := s.api.call(ctx, http.MethodPost, "/api/images/pull", map[string]string{"ref": ref}, &out); err != nil {
			return nil, err
		}
		result := map[string]any{"ref": ref, "run_id": out.RunID}
		if out.RunID == 0 {
			return nil, errors.New("DockerMan 未返回 run_id")
		}
		if !boolArg(args, "wait", true) {
			result["status"] = "running"
			return result, nil
		}
		r, err := s.api.waitRun(ctx, out.RunID, time.Duration(intArg(args, "timeout_seconds", 600, 5, 3600))*time.Second)
		result["run"] = runSummary(r)
		if err != nil {
			return result, err
		}
		if r.Status != "success" {
			return result, fmt.Errorf("拉取 %s 未成功（状态 %s）：%s\n日志尾部：%s", ref, r.Status, r.Error, lastLines(r.Log, 15))
		}
		var imgs struct {
			Images []struct {
				ID       string   `json:"id"`
				RepoTags []string `json:"repo_tags"`
				Size     int64    `json:"size"`
				Created  int64    `json:"created"`
				Used     bool     `json:"used"`
			} `json:"images"`
		}
		if err := s.api.call(ctx, http.MethodGet, "/api/images", nil, &imgs); err == nil {
			wanted := []string{ref}
			if !strings.Contains(ref, ":") {
				wanted = append(wanted, ref+":latest")
			}
			matched := []map[string]any{}
			for _, img := range imgs.Images {
				for _, tag := range img.RepoTags {
					for _, want := range wanted {
						if tag == want {
							matched = append(matched, map[string]any{
								"image_id": img.ID, "repo_tags": img.RepoTags,
								"size": img.Size, "created": img.Created, "used": img.Used,
							})
						}
					}
				}
			}
			result["images"] = matched
			if len(matched) == 0 {
				result["note"] = "拉取成功；镜像列表未出现同标签条目，可能按摘要存储，可用 dockerman_list_images 复核"
			}
		}
		return result, nil

	case "dockerman_create_compose_project":
		name := strArg(args, "name")
		if name == "" {
			return nil, errors.New("缺少 name 参数")
		}
		var out map[string]any
		if err := s.api.call(ctx, http.MethodPost, "/api/compose/projects", map[string]any{"name": name, "content": strArg(args, "content")}, &out); err != nil {
			return nil, err
		}
		return out, nil

	case "dockerman_list_compose_projects":
		var out map[string]any
		if err := s.api.call(ctx, http.MethodGet, "/api/compose/projects", nil, &out); err != nil {
			return nil, err
		}
		return out, nil

	case "dockerman_deploy_compose", "dockerman_compose_action":
		project := strArg(args, "project")
		if project == "" {
			return nil, errors.New("缺少 project 参数（Compose 项目目录名）")
		}
		action := "update"
		if name == "dockerman_compose_action" {
			action = strArg(args, "action")
		}
		switch action {
		case "config", "up", "start", "stop", "restart", "pull", "update", "down", "ps", "logs", "clean":
		default:
			return nil, fmt.Errorf("action %q 不是 DockerMan 支持的 Compose 操作", action)
		}
		tail := intArg(args, "tail", 200, 1, 2000)
		if (action == "clean" || action == "delete") && !boolArg(args, "confirm", false) {
			return nil, errors.New("clean/delete 需要明确传 confirm=true")
		}
		runID, err := s.startComposeOp(ctx, project, action, tail, boolArg(args, "confirm", false))
		if err != nil {
			return nil, err
		}
		result := map[string]any{"project": project, "action": action, "run_id": runID}
		if !boolArg(args, "wait", true) {
			result["status"] = "running"
			return result, nil
		}
		timeout := 900
		if name == "dockerman_compose_action" {
			timeout = 600
		}
		r, err := s.api.waitRun(ctx, runID, time.Duration(intArg(args, "timeout_seconds", timeout, 5, 3600))*time.Second)
		result["run"] = runSummary(r)
		if err != nil {
			return result, err
		}
		if r.Status != "success" {
			return result, fmt.Errorf("项目 %s 的 %s 未成功（状态 %s）：%s\n日志尾部：%s", project, action, r.Status, r.Error, lastLines(r.Log, 20))
		}
		if name != "dockerman_deploy_compose" {
			return result, nil
		}
		// 部署成功后再读真实状态：版本、每个服务的镜像与镜像 ID、容器健康。
		var health, ready map[string]any
		if err := s.api.call(ctx, http.MethodGet, "/api/health", nil, &health); err == nil {
			result["version"] = health["version"]
			result["commit"] = health["commit"]
		}
		if err := s.api.call(ctx, http.MethodGet, "/api/health/ready", nil, &ready); err == nil {
			result["ready"] = ready
		}
		var detail struct {
			Project  map[string]any   `json:"project"`
			Services []map[string]any `json:"services"`
		}
		if err := s.api.call(ctx, http.MethodGet, "/api/compose/projects/"+url.PathEscape(project), nil, &detail); err == nil {
			result["services"] = detail.Services
		}
		if rows, _, _, err := s.containers(ctx); err == nil {
			matched := []containerRow{}
			for _, row := range rows {
				if row.Project == project {
					matched = append(matched, row)
				}
			}
			result["containers"] = matched
		}
		return result, nil

	case "dockerman_get_run":
		id := int64(intArg(args, "run_id", 0, 0, 1<<31))
		if id == 0 {
			return nil, errors.New("缺少 run_id 参数")
		}
		if !boolArg(args, "wait", true) {
			var r run
			if err := s.api.call(ctx, http.MethodGet, fmt.Sprintf("/api/runs/%d", id), nil, &r); err != nil {
				return nil, err
			}
			return runSummary(r), nil
		}
		r, err := s.api.waitRun(ctx, id, time.Duration(intArg(args, "timeout_seconds", 600, 5, 3600))*time.Second)
		result := runSummary(r)
		if err != nil {
			return result, err
		}
		return result, nil

	case "dockerman_check_self_update":
		image, err := s.selfUpdateImage(ctx, strArg(args, "image"))
		if err != nil {
			return nil, err
		}
		body := map[string]any{"image": image}
		registryBody(body)
		var out map[string]any
		if err := s.api.call(ctx, http.MethodPost, "/api/system/update/check", body, &out); err != nil {
			return nil, err
		}
		return out, nil

	case "dockerman_apply_self_update":
		image, err := s.selfUpdateImage(ctx, strArg(args, "image"))
		if err != nil {
			return nil, err
		}
		body := map[string]any{"image": image}
		registryBody(body)
		var out struct {
			RunID      int64 `json:"run_id"`
			Restarting bool  `json:"restarting"`
		}
		if err := s.api.call(ctx, http.MethodPost, "/api/system/update", body, &out); err != nil {
			return nil, err
		}
		result := map[string]any{
			"image": image, "run_id": out.RunID, "restarting": out.Restarting,
			"note": "DockerMan 正在重建自己的容器，期间短暂断线属正常；已核验的恢复结果见下方字段",
		}
		// 自更新只替换 DockerMan 自身；用存活与就绪接口确认恢复，而不是只看回执。
		deadline := time.Now().Add(time.Duration(intArg(args, "timeout_seconds", 180, 15, 900)) * time.Second)
		for {
			var health, ready map[string]any
			healthErr := s.api.call(ctx, http.MethodGet, "/api/health", nil, &health)
			readyErr := s.api.call(ctx, http.MethodGet, "/api/health/ready", nil, &ready)
			if healthErr == nil && readyErr == nil && health["status"] == "alive" {
				result["version"] = health["version"]
				result["commit"] = health["commit"]
				result["ready"] = ready
				var sys map[string]any
				if err := s.api.call(ctx, http.MethodGet, "/api/system", nil, &sys); err == nil {
					result["system"] = sys
				}
				result["recovered"] = true
				return result, nil
			}
			if time.Now().After(deadline) {
				result["recovered"] = false
				return result, fmt.Errorf("已提交自更新（run_id=%d），但在限定时间内未恢复存活/就绪；请用 dockerman_status 继续核验，不要重复提交", out.RunID)
			}
			time.Sleep(3 * time.Second)
		}
	}
	return nil, fmt.Errorf("未知工具：%s", name)
}
