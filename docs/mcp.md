# DockerMan MCP 服务

把 DockerMan 现有的 `/api` 暴露成 MCP 工具，让 Agent（DS Bot 等）直接完成「拉镜像 → 更新容器 / Compose 项目 → 回读版本与健康」。

**薄封装，不是第二套 Docker 逻辑**：所有动作都调用 DockerMan 自己的接口（`POST /api/images/pull`、`POST /api/compose/projects/{dir}/op`、`POST /api/system/update`…），因此和网页端共用同一把资源锁、同一份 Compose 目录、同一套自更新实现。

## 快速开始

```bash
# 编译（Windows 本机；Linux 用 GOOS=linux）
go build -trimpath -ldflags "-s -w" -o bin/dockerman-mcp.exe ./cmd/dockerman-mcp
```

跑一次握手自检（只读，不碰 Docker）：

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"probe","version":"0"}}}' \
  | DOCKERMAN_URL=http://10.0.0.3:10001 ./bin/dockerman-mcp.exe
```

## 环境变量

| 变量 | 必填 | 说明 |
|---|---|---|
| `DOCKERMAN_URL` | 否 | DockerMan 地址，默认 `http://127.0.0.1:10001` |
| `DOCKERMAN_USERNAME` | 是 | 管理员用户名（与网页登录同一个账号） |
| `DOCKERMAN_PASSWORD` | 是 | 管理员密码；**只从环境变量/密钥库读取，不写进代码、仓库、日志** |
| `DOCKERMAN_INSECURE_TLS` | 否 | `1` 时跳过证书校验，仅用于自签证书的本机实例 |
| `DOCKERMAN_REGISTRY_USERNAME` / `DOCKERMAN_REGISTRY_PASSWORD` | 否 | 私有/受限镜像仓库凭据（如访问受限的 ghcr 包），只由自更新检查与更新接口使用 |

鉴权走 DockerMan 现有机制：`POST /api/auth/login` 换会话 Cookie，写操作自动附 `X-CSRF-Token`；会话失效时自动重登一次。密码不进命令行参数、不进工具入参、不进日志。

## 工具清单

当前提供 18 个工具；面板侧栏「MCP 设置」列出名称并控制工具调用启停。

| 工具 | 作用 |
|---|---|
| `dockerman_status` | 版本、提交、存活/就绪、自更新能力 |
| `dockerman_list_containers` | 容器列表，可按 Compose 项目/运行状态过滤 |
| `dockerman_container_detail` | 单容器详情：状态、健康、挂载、端口、重启策略 |
| `dockerman_container_action` | 启动 / 停止 / 重启（容器删除仍用面板操作） |
| `dockerman_container_logs` | 读取容器日志 |
| `dockerman_container_stats` | 容器 CPU、内存、网络和 I/O 统计 |
| `dockerman_container_exec` | 在容器内执行命令（沿用服务端保护规则） |
| `dockerman_list_images` | 本地镜像与占用情况 |
| `dockerman_image_updates` | 镜像远程更新检查结果（不拉取） |
| `dockerman_scan_images` | 立刻跑一轮更新检查并等扫描结束，返回完整结果 |
| `dockerman_pull_image` | 拉取镜像（含 ghcr 私有源），默认等到结束并回读镜像 ID |
| `dockerman_list_compose_projects` | Compose 项目列表（项目名 = 目录名） |
| `dockerman_create_compose_project` | 新建项目并写入默认或自定义 Compose YAML |
| `dockerman_deploy_compose` | **核心**：对项目执行 pull → up -d，完成后回读版本、提交、每服务镜像、容器健康 |
| `dockerman_compose_action` | up/start/stop/restart/pull/down/clean/delete/ps/logs/config；clean/delete 必须传 `confirm:true` |
| `dockerman_get_run` | 查执行记录状态与日志尾部（长任务不占上下文） |
| `dockerman_check_self_update` | 检查 DockerMan 自身新镜像（只读注册表） |
| `dockerman_apply_self_update` | 执行自更新并等待恢复，回读新版本与提交 |

典型部署用法：写完新镜像并推到 `ghcr.io/...` 后，调 `dockerman_deploy_compose`（项目名）即可；返回里带 `version`、`commit`、`services[].image`、`containers[].health`。长任务可传 `wait:false` 拿 `run_id`，再用 `dockerman_get_run` 收尾。

## 接进 DS Bot

**方式一（界面）**：`Settings → Capabilities → Shared capabilities → Add capability` → Type 选 MCP 的 **Local command**：

- Command：`C:\Users\Administrator\Desktop\deepseek\dockerman\bin\dockerman-mcp.exe`
- Env：
  - `DOCKERMAN_URL=http://10.0.0.3:10001`
  - `DOCKERMAN_USERNAME=<管理员用户名>`
  - `DOCKERMAN_PASSWORD=$DSH_SECRET_DOCKERMAN_PASSWORD`

密码先存到 `Settings → Secrets`（名字 `DOCKERMAN_PASSWORD`），MCP 定义里只写占位符 `$DSH_SECRET_DOCKERMAN_PASSWORD`，不落明文。保存后需要在设置里给这条本地命令点一次 **Allow**（Bot 不能代替用户批准），再把能力挂到对应 Bot 的 **Capabilities**。

**方式二（Bot 调用）**：

```
save_capability(
  name="dockerman", kind="mcp", transport="stdio",
  command="C:\\Users\\Administrator\\Desktop\\deepseek\\dockerman\\bin\\dockerman-mcp.exe",
  env={"DOCKERMAN_URL":"http://10.0.0.3:10001",
       "DOCKERMAN_USERNAME":"<管理员用户名>",
       "DOCKERMAN_PASSWORD":"$DSH_SECRET_DOCKERMAN_PASSWORD"},
  description="DockerMan：拉镜像、部署 Compose 项目、容器操作、自更新")
attach_capability("dockerman")
```

之后每次写入/部署类调用仍受 DS Bot 的审批策略约束。

## MCP 设置

面板侧栏「MCP 设置」可启用/停用 MCP 工具调用并查看工具目录。停用后除状态查询外的工具调用返回明确状态。

## 边界

- 一位管理员、一个实例：MCP 进程只连 `DOCKERMAN_URL` 指向的那台 DockerMan。
- 不提供独立容器/卷删除或 `docker system prune` 工具；Compose `clean/delete` 会清理该项目数据卷与镜像，并要求调用方显式传 `confirm:true`。
- `down` 保留卷；`clean` 清理镜像与卷但保留项目配置目录，`delete` 还会删除项目目录。
- 写操作在 DockerMan 内串行，与定时任务、网页操作互斥，不会并发打架。
- 自更新只替换 DockerMan 自己的容器；`dockerman_apply_self_update` 会等到 `/api/health` 与 `/api/health/ready` 恢复后才返回，超时不代表失败，用 `dockerman_status` 复核，不要重复提交。

## 测试

```bash
go test ./cmd/dockerman-mcp/
```

测试用 `httptest` 假 DockerMan 覆盖登录/CSRF、工具清单、部署编排（含轮询）、拉取回读镜像 ID、非法 action 拒绝、缺凭据提示。