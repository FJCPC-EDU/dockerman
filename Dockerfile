# Dockerman 多阶段构建:Go 后端 + React 前端 -> 单个精简运行镜像。
# 构建上下文为仓库根目录。

# ---- 阶段 1:前端 ----
FROM node:20-alpine AS frontend
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# ---- 阶段 2:后端 ----
FROM golang:1.23-alpine AS backend
WORKDIR /src
COPY go.mod ./
COPY cmd/ ./cmd/
COPY internal/ ./internal/
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/dockerman ./cmd/dockerman

# ---- 阶段 3:运行 ----
FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata
ENV TZ=Asia/Shanghai
WORKDIR /app
COPY --from=backend /out/dockerman /app/dockerman
COPY --from=frontend /src/web/dist /app/web/dist
# 运行时需要 docker CLI(编排页会调用 docker compose)与 docker.sock 访问。
RUN apk add --no-cache docker-cli docker-cli-compose git openssh-client
EXPOSE 8080
# /app/data: 应用自身数据(导航条目、通知、历史等)。
# 项目根目录不在这里声明 VOLUME —— 它由 compose 以宿主机同路径读写挂载提供,
# 声明 VOLUME 会让 compose 复用旧容器的匿名卷,导致残留 /app/project 掛载。
VOLUME ["/app/data"]
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
ENTRYPOINT ["/app/dockerman"]
CMD ["-addr", "0.0.0.0:8080", "-engine", "unix:///var/run/docker.sock", "-web", "/app/web/dist", "-project-root", "/app/project", "-data", "/app/data"]
