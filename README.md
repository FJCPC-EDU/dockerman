# Dockerman

一个轻量的 Docker 管理工具。后端用 Go,前端用 TypeScript + React,界面全中文。

## 功能

- **总览**:引擎版本、容器/镜像数量、运行状态统计
- **容器**:列表、详情、启动、停止、重启、暂停、恢复、删除、日志、实时事件
- **镜像**:列表、详情、拉取(带进度)、删除、打标签
- **编排**:项目列表、创建(粘贴 compose 文本)、启动、停止、删除
- **卷**:列表、删除
- **网络**:列表、删除
- **设置**:引擎地址、状态

## 目录

```
cmd/dockerman/        程序入口
internal/engine/      Docker Engine HTTP 客户端(可注入地址)
internal/api/         HTTP 接口与路由
internal/store/      本地 JSON 存储(编排项目等应用数据)
internal/testengine/  内存版 Docker Engine 兼容服务(仅用于自动化测试)
web/                  React + TypeScript 前端
.tools/               便携 Go 工具链(本地构建用)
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

`-engine` 支持 `unix:///var/run/docker.sock`、`npipe:////./pipe/docker_engine`、`tcp://host:port`。
默认按平台自动选择本机 Docker 守护进程。前端开发模式用 `npm run dev`,Vite 会把 `/api` 代理到后端。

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
