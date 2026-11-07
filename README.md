# Dockerman

一个轻量的 Docker 管理工具。后端用 Go,前端用 TypeScript + React,界面全中文。

## 界面

左侧导航分三组,共 12 个页面,顶栏含面包屑、全局搜索、主题切换与快捷操作:

- **总览**:仪表盘(统计卡片、快捷入口、CPU/内存/磁盘、系统事件)、导航页
- **服务**:应用商店、教程、定时任务
- **Docker 管理**:Compose、容器、镜像、数据卷、网络、端口、空间清理

另有设置页(点顶栏齿轮)。支持 8 套主题配色、侧边栏折叠、移动端底部导航。

## 后端功能

- **容器**:列表、详情、启动、停止、重启、暂停、恢复、删除、日志
- **镜像**:列表、详情、拉取(带流式进度)、删除、打标签
- **卷 / 网络**:列表、删除
- **编排项目**:本地保存 compose 文本、调用 `docker compose` 启停
- **设置**:引擎地址与连接状态

## 快速部署

两种方式二选一,都把面板开在 `http://localhost:8080`。

### 方式一:用已发布的镜像(推荐)

镜像由 `.github/workflows/ghcr.yml` 自动构建并发布到 GitHub Container Registry。

```bash
docker compose pull
docker compose up -d
```

`docker-compose.yml` 使用 `ghcr.io/wjma-git/dockerman:latest`,并挂载宿主机的
`/var/run/docker.sock`,让面板管理宿主机上的 Docker。

### 方式二:本地从源码构建

```bash
docker compose -f docker-compose.build.yml up -d --build
```

`Dockerfile` 是多阶段构建:Go 编译后端、Node 编译前端,最终产物是一个带
docker CLI 的 Alpine 运行镜像。构建上下文由 `.dockerignore` 排除本地工具链与缓存。

> 仓库保持私有,但 GHCR 镜像设为公开后,任何人都可以匿名拉取,无需登录。
> 若镜像仍是私有状态,则需要先登录:
> `docker login ghcr.io -u WJMA-GIT -p <有 read:packages 权限的 PAT>`

## 目录

```
cmd/dockerman/        程序入口
cmd/testengine/       本地端到端测试用的兼容引擎服务
internal/engine/      Docker Engine HTTP 客户端(可注入地址)
internal/api/         HTTP 接口与路由
internal/store/      本地 JSON 存储(编排项目等应用数据)
internal/testengine/  内存版 Docker Engine 兼容服务(仅用于自动化测试)
web/                  React + TypeScript 前端
web/src/pages/        12 个界面页面
.github/workflows/    GHCR 镜像构建工作流
.tools/               便携 Go 工具链(本地构建用,不入库)
```

## 本地构建与运行

```powershell
# 后端(使用项目内便携 Go)
.\.tools\go\bin\go.exe build -o dockerman.exe .\cmd\dockerman

# 前端
cd web
npm install --cache ..\.npm-cache
npm run build        # 产物 web/dist

# 启动(前端产物由后端同端口托管)
.\dockerman.exe -addr 127.0.0.1:8080 -engine tcp://127.0.0.1:2375 -web .\web\dist
```

`-engine` 支持 `unix:///var/run/docker.sock` 和 `tcp://host:port`。
默认按平台自动选择本机 Docker 守护进程。前端开发模式用 `npm run dev`,Vite 会把 `/api` 代理到后端。

容器内默认以 `-engine unix:///var/run/docker.sock` 运行;若你的 Docker 守护进程
只暴露 TCP,可在 compose 里覆盖 `command`,例如:

```yaml
command: ["-addr", "0.0.0.0:8080", "-engine", "tcp://127.0.0.1:2375", "-web", "/app/web/dist", "-data", "/app/data"]
```

## GHCR 工作流

`.github/workflows/ghcr.yml` 在以下时机触发:推送到 `main`、推送 `v*` 标签、手动运行。

- 使用 `GITHUB_TOKEN` 登录 GHCR,权限 `packages: write`。
- 用 Buildx 构建 `linux/amd64` 与 `linux/arm64` 两个架构。
- 标签:`latest`(默认分支)、分支名、版本标签、提交 SHA。
- 镜像名为 `ghcr.io/<仓库所有者>/<仓库名>`,即 `ghcr.io/wjma-git/dockerman`。

## 测试

```powershell
.\.tools\go\bin\go.exe test ./...
```

`internal/testengine` 提供无需 Docker 的兼容引擎,集成测试覆盖所有接口。
用真实镜像做端到端验证时,测试镜像为 `mawjgit/heart-rate-share:latest`(来自 heart-rate-share 仓库)。

## 约定

- 所有对外文案为中文;代码标识符、API 路径为英文。
- 后端不引入第三方 Go 依赖;引擎调用全部走 Docker Engine HTTP API。
- 前端只允许通过 `web/src/api.ts` 访问后端。
- 应用自身的数据(编排项目)存在 `data/`,Docker 资源一律以引擎为准,不做镜像缓存。
