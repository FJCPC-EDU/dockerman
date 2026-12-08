package mcpmanifest

type Tool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	Example     map[string]any `json:"example"`
}

// Tools is the tool documentation and argument-example manifest served to the UI.
func Tools() []Tool {
	return []Tool{
		{Name: "dockerman_status", Description: "查看 DockerMan 实例状态：版本、提交、Docker 是否就绪、自身更新能力。无需参数，适合每次部署前后调用。", Example: map[string]any{}},
		{Name: "dockerman_list_containers", Description: "列出宿主机容器（名称、镜像、状态、健康、Compose 项目）。", Example: map[string]any{}},
		{Name: "dockerman_container_detail", Description: "查看单个容器详情：状态、健康、挂载、端口、重启策略、Compose 归属。", Example: map[string]any{"container": "<容器名>"}},
		{Name: "dockerman_container_action", Description: "启动 / 停止 / 重启容器，返回执行后的真实状态与健康。删除容器请让用户在网页确认，此工具不做删除。", Example: map[string]any{"container": "<容器名>", "action": "restart"}},
		{Name: "dockerman_container_logs", Description: "读取容器最近日志行。", Example: map[string]any{"container": "<容器名>", "tail": 100}},
		{Name: "dockerman_container_stats", Description: "读取容器 CPU、内存、网络和 I/O 统计。", Example: map[string]any{"container": "<容器名>"}},
		{Name: "dockerman_container_exec", Description: "在容器内执行命令并返回输出（DockerMan 受保护容器沿用服务端保护规则）。", Example: map[string]any{"container": "<容器名>", "command": "pwd"}},
		{Name: "dockerman_list_images", Description: "列出本地镜像（引用、镜像 ID、大小、是否被容器使用）。", Example: map[string]any{}},
		{Name: "dockerman_image_updates", Description: "查询镜像远程更新检查结果（不触发拉取或部署）。", Example: map[string]any{}},
		{Name: "dockerman_scan_images", Description: "立刻跑一轮镜像更新检查（不拉取、不部署），等扫描结束后返回完整结果。用于验收「某镜像是否被误报有更新」。", Example: map[string]any{}},
		{Name: "dockerman_pull_image", Description: "拉取指定镜像（含 ghcr.io 等私有源，走 DockerMan 现有拉取逻辑与镜像源设置），默认等待拉取结束并返回镜像 ID 与日志摘要。", Example: map[string]any{"ref": "nginx:1.27"}},
		{Name: "dockerman_create_compose_project", Description: "在 Compose 根目录新建项目并写入 docker-compose.yml。", Example: map[string]any{"name": "demo"}},
		{Name: "dockerman_list_compose_projects", Description: "列出 Compose 项目（目录名、文件组合、服务数、运行状态）。项目名即目录名，部署时用它。", Example: map[string]any{}},
		{Name: "dockerman_deploy_compose", Description: "更新并部署一个 Compose 项目：复用 DockerMan 的「先 pull 再 up -d」流程（不 down、不删卷），等待完成后返回运行状态、每个服务的镜像与镜像 ID、健康检查。这就是“用新镜像更新服务”的工具。", Example: map[string]any{"project": "<项目名>"}},
		{Name: "dockerman_compose_action", Description: "对 Compose 项目执行其他操作：up（部署不拉取）、start/stop/restart、pull（只拉取）、down（保留卷）、ps/logs/config；clean/delete 必须显式传 confirm=true。", Example: map[string]any{"project": "<项目名>", "action": "ps"}},
		{Name: "dockerman_get_run", Description: "查询一次 DockerMan 执行记录（部署/拉取/定时任务）的状态与日志尾部。", Example: map[string]any{"run_id": 1}},
		{Name: "dockerman_check_self_update", Description: "检查 DockerMan 自身是否有新镜像（只读注册表元数据，不拉取、不重建容器）。image 留空则检查当前运行镜像对应的引用。", Example: map[string]any{}},
		{Name: "dockerman_apply_self_update", Description: "确认并执行 DockerMan 自身更新：服务端会再次检查，只替换 DockerMan 自己的容器，其他容器不动。DockerMan 会短暂重启，本工具会等待它恢复并回读新版本与提交。", Example: map[string]any{}},
	}
}
