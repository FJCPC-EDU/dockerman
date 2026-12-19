# syntax=docker/dockerfile:1

# ---- 阶段 1：前端构建。vite outDir=../internal/frontend/dist，相对 /src/web 即 /src/internal/frontend/dist ----
FROM node:20-alpine AS web-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build && \
    test "$(find /src/internal/frontend/dist/assets -maxdepth 1 -name 'index-*.js' | wc -l)" -eq 1 && \
    entry=$(sed -n 's/.*src="\/assets\/\(index-[^"]*\.js\)".*/\1/p' /src/internal/frontend/dist/index.html) && \
    test -n "$entry" && test -f "/src/internal/frontend/dist/assets/$entry" && \
    grep -Fq 'ghcr.io/fjcpc-edu/dockerman:latest' "/src/internal/frontend/dist/assets/$entry" && \
    ! grep -R -F -q 'ghcr.io/wjma-git/dockerman:latest' /src/internal/frontend/dist

# ---- 阶段 2：Go 编译。modernc.org/sqlite 是纯 Go，CGO 必须关 ----
FROM golang:1.23-alpine AS go-builder
ENV GOPROXY=https://proxy.golang.org,direct
ARG VERSION=dev
ARG GIT_COMMIT=unknown
WORKDIR /src
COPY go.mod go.sum* ./
RUN go mod download
# 不把历史 dist 带进编译阶段；只使用阶段 1 刚生成且已核验的入口与资源。
COPY . .
# go:embed all:dist 需要此目录；先清掉构建上下文里的旧产物，再复制阶段 1 的新产物。
RUN rm -rf /src/internal/frontend/dist
COPY --from=web-builder /src/internal/frontend/dist ./internal/frontend/dist
RUN mkdir -p /out && \
    CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w -X dockerman/internal/api.Version=${VERSION} -X dockerman/internal/api.Commit=${GIT_COMMIT}" -o /out/dockerman .

# ---- 阶段 3：运行时。不含 Node/npm；默认 root 以访问 docker.sock ----
FROM alpine:3.20 AS runtime
# 后端通过 exec.CommandContext("docker", "compose", ...) 执行 Compose 操作，
# 所以 docker CLI、Compose v2 插件、buildx 插件必须都在镜像里（含 build: 的项目需要 buildx）。
# 备选方案：若 apk 源缺少某个插件包，改用官方 GitHub release 的固定版本静态二进制放到
# /usr/local/lib/docker/cli-plugins/：docker-compose v2.29.7、buildx v0.17.1，
# 下载后以官方公布的 sha256 校验和 `sha256sum -c` 校验并 chmod +x。
RUN apk add --no-cache \
        ca-certificates \
        tzdata \
        docker-cli \
        docker-cli-compose \
        docker-cli-buildx && \
    docker --version && docker compose version && docker buildx version
COPY --from=go-builder /out/dockerman /usr/local/bin/dockerman
ENV TZ=Asia/Shanghai \
    DOCKERMAN_DATA_DIR=/data \
    DOCKERMAN_COMPOSE_ROOT=/opt/stacks \
    DOCKER_HOST=unix:///var/run/docker.sock
WORKDIR /app
EXPOSE 10001
VOLUME ["/data"]
# 只判断应用存活；/api/health/ready 才检查 Docker 后端可用状态
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD wget -qO- http://127.0.0.1:10001/api/health || exit 1
ENTRYPOINT ["/usr/local/bin/dockerman"]
