<img src="web/public/dockerman-icon.svg" width="96" height="96" alt="DockerMan 成年健身男人举着鲸鱼集装箱图标，八块腹肌" />

# DockerMan

**v0.8.25** 镜像删除请求异常时同步刷新镜像列表与更新状态，覆盖客户端超时但服务端可能已完成操作的情况。

**v0.8.24** 镜像删除、单标签移除和拉取结束后同时刷新镜像列表与更新状态，手动刷新也使用同一入口；Compose 引用本地身份未知且没有有效 ImageID 时退出跟踪并跳过远端请求，保留 unknown 原因而非误判为最新。

**v0.8.22** 空间清理页统一使用 MB/GB 显示：不足 1 MiB 按 1 MB，超过 1024 MiB 显示 GB，未知值不再显示成 0；清理日志同时兼容既有字节格式。GHCR 发布前增加 Go 全量测试、静态检查及注册表回退回归测试。

**v0.8.23** 镜像更新状态仅投影仍存在且指向当前 ImageID 的本地标签，移除标签或镜像替换后旧结果不再残留；Compose 配置引用缺少本地镜像时标为 missing 并跳过注册表请求。镜像页支持移除单个来源标签，携带预期 ImageID 防止确认期间标签被重指向；保护被容器使用镜像的最后一个标签。

**v0.8.21** 空间清理按确认清单逐项复核，按对象 ID 去重计数。预览后新增或已被引用的镜像不会纳入本次清理。面板容量与清理日志统一显示 MB 和 GB，容器页增加可写层大小。

**v0.8.20** Docker 客户端现在按 Docker CLI 的方式把 `/run/docker-cli/config.json` 里的 `HttpHeaders` 作为 Engine API 请求头带上（值不落日志、不暴露）。飞牛（fnOS）把镜像加速的鉴权头 `X-Meta-Sign` / `X-Meta-Token` 放在这里，之前 DockerMan 未转发导致未指定源的 `docker.io` 拉取被 mirror 拒绝并顺位回退到 registry-1.docker.io 超时；现在未指定源的 Docker Hub 引用会真正走飞牛镜像加速。只有 mirror 真实连接失败才回退容器侧下载；日志会记录 mirror 列表与耗时。修复诊断把 `HttpHeaders` 误判为 malformed 的类型错误。

**v0.8.19** 镜像 identity 解析改为可降级：注册表仅能取到 manifest digest、或 config 摘要无法取得时，不再直接判定「registry config identity is unavailable」并跳过拉取，而是继续按原 tag 拉取，再用 manifest digest / 拉取结果 RepoDigest / config digest 逐层校验身份；daemon 网络仍不通时保留 v0.8.16 起的容器侧「下载 + docker load」回退。修复「镜像其实拉得动、却被 identity 预检拦下」的问题。

**v0.8.18** 拉取回退增加重试：容器侧「下载 + docker load」整体重试最多 3 次（退避 2s/4s）。镜像仓库边缘偶发在清单或层传输中途断开（表现为 EOF / 导入时 unexpected EOF），重试可自愈，避免单次抖动导致整次拉取失败。

**v0.8.17** 修正 v0.8.16 拉取回退的网络路径：容器侧下载改用面板注册表客户端同一套 transport（与手动扫描一致，遵守面板代理/NoProxy 设置），不再受进程环境里失效的 HTTP(S)_PROXY 影响；解决 daemon 直连超时、回退下载又因环境代理而 dial 超时的问题。

**v0.8.16** 拉取回退修复：当 daemon 自身网络拉不到镜像（典型为 Docker Hub 在 daemon 侧超时，而 DockerMan 主机的网络可达该注册表）且本机 identity 解析成功时，DockerMan 改用自身网络下载镜像，再经 Docker Engine `ImageLoad` 以 `docker save` tar 灌入 daemon，daemon 全程无需直连注册表。仅在 transport 类错误（超时/拒绝连接/域名解析失败等）时触发，注册表明确拒绝（tag 不存在、鉴权失败）不触发；导入后仍按 config digest 校验身份并维持原有回滚备份语义。

**v0.8.15** 镜像拉取诊断增强：向任务流追加非敏感的 daemon 侧事实——镜像加速地址（仅主机名）、registry index、架构、是否配置 HTTP 代理、CLI 凭据文件结构（仅 registry 主机与自定义 header 的键名，绝不记录令牌/取值），以及每条拉取来源的 identity 解析结果与失败错误的真实目标主机（`daemon-error-host`）。便于定位「daemon 实际访问了哪个 registry / mirror、失败在哪一跳」，不改变任何拉取行为。

**v0.8.14** 巡检修复：镜像扫描状态的 `tracked` 指针改为深复制，调用方修改快照不再污染后台状态；Compose 保存和还原统一使用独占随机临时文件、写入同步后原子替换，保留同名旧临时路径与文件权限；前端自测归一化 CRLF，并允许通过 `DOCKERMAN_PLAYWRIGHT_MODULE` 指定已有 Playwright 安装，支持独立 worktree 复现。

**v0.8.13** 修复自更新 helper 残留导致的「检查更新」误报 409：当容器在自更新之外被重建（如 `docker compose up -d --force-recreate`）后，若残留一个指向已不存在目标容器的 helper，面板不再永久报「同名 helper 属于其他目标容器」，改为核验其目标容器已消失即视为可清理的陈旧 helper（检查更新放行、下次自更新自动清除），仍在的面板外容器 helper 依旧保留不动。
**v0.8.12** 镜像更新与自更新向 daemon 请求 registry 中真实存在的 tag；本地临时 tag 仅用于回滚备份。拉取后校验 config digest 与 registry 元数据一致，才更新正式标签或启动独立更新 helper。daemon 原始拉取错误会保留诊断细节并脱敏；自更新 helper 锁定已核验的 config digest，原容器继续作为健康检查失败时的回滚副本。
**v0.8.10** 修复镜像更新与自更新的拉取路由：元数据仍可走应用配置的镜像源，但 daemon 拉取 Docker Hub 镜像时保留原始 `docker.io` 引用，强制交给飞牛 registry mirror，恢复强制更新并避免 `Client.Timeout exceeded while awaiting headers`。
**v0.8.9** 修复主机文件下载内联执行风险、上传超限错误处理、Compose 备份路径越界和配置写入与部署并发冲突；更新 Compose 页面自测以匹配当前操作与确认行为。
**v0.8.8** 恢复「同时更新多个」并发能力：镜像拉取的全局单槽信号量改为可配置并发上限（`DOCKERMAN_MAX_CONCURRENT_PULLS`，默认 4，上限 16）的加权信号量，跨项目可并行拉取/更新，同镜像引用按引用互斥、扫描仍独占全部配额；Compose 页面把全局忙碌态改为按项目区分的忙碌态，不同项目可同时操作，同一项目仍互斥。
**v0.8.7** 自更新后的新容器现在继承新镜像中的 `org.opencontainers.image.*` 标签，容器详情的 revision/version 不再残留旧版本元数据。
**v0.8.6** MCP 扩展至 18 个工具。Compose 项目支持新建、彻底删除和保留配置的资源清理；容器文件支持 multipart 流式上传（最大 1 GiB）；新增受限于已挂载 Compose 根目录的宿主机文件浏览/上传/下载，以及 MCP 工具目录与启停设置。
**v0.8.5** 同一引用被多个容器指向时以「运行中」的容器为准：自更新助手这类已退出的旧容器继续挂着上一版镜像，过去会让 `dockerman` 自身的更新检查掉进「maps to multiple current container image IDs」的 unknown；现在只有运行中的容器决定当前镜像，仍有两个运行中容器指向不同镜像时才判 unknown。
**v0.8.4** 修镜像更新误报：检测口径统一为平台 config digest——远端先取 index/manifest 再按 linux/amd64 选 child 取 `config.digest`，本地取 `docker image inspect .Id`，并补齐「index 里没有 amd64 必须明确报错」的用例；Compose 的 up/更新部署成功后立刻复查该项目的镜像状态，不再保留部署前的旧标记；面板不再显示已不被任何项目或本地标签引用的历史记录（如迁移前的旧 registry 引用）。新增 MCP 工具 `dockerman_scan_images` 触发并等待一轮扫描。
**v0.8.3** 新增 MCP 服务：`cmd/dockerman-mcp` 把现有 `/api` 薄封装成 13 个 MCP 工具（拉镜像、部署 Compose 项目、容器启停、镜像/容器查询、自更新检查与执行），让 Agent 能把新镜像直接更新上线；登录沿用管理员账号换 Cookie + CSRF，密码只从环境变量/密钥库读取。用法见 [docs/mcp.md](docs/mcp.md)。

**v0.8.2** 标签补回交给更新助手：拉取按不可变摘要进行，Docker 只写 RepoDigest 不写 RepoTag，所以运行镜像本来永远没有标签。现在把用户填写的引用（如 `ghcr.io/wjma-git/dockerman:latest`）作为参数传给更新助手，由助手在换容器前给新镜像打回标签，新容器的镜像字段也写成这个可读引用；标签逻辑因此始终与即将运行的版本一致，不会出现"上一版代码修下一版问题"的错位。

**v0.8.1** 无标签镜像不再删不掉：自更新拉取后把用户配置的标签（如 `ghcr.io/wjma-git/dockerman:latest`）补回到新镜像上，运行镜像不再是一行没有标签的记录；仍被容器引用的镜像删除时直接拒绝并点名容器（`镜像仍被容器引用（dockerman、dockerman-self-update）`），不再抛出 Docker 的英文 conflict；镜像页对这类行显示「无标签 · 使用中」并收起删除按钮。

**v0.8.0** 列宽拖动改为单边换宽：一条分隔线只改变它自己与紧邻那一列（变宽自右邻借、变窄把差值交给右邻），其余列宽度不动，分隔线严格跟随指针；最后一列不再显示手柄（它的右边缘就是容器边缘）。

**v0.7.9** 镜像引用完整可见：列被压窄时镜像行折行显示，`ghcr.io/wjma-git/dockerman:latest` 不再被省略号截成半个标签。

**v0.7.8** 短镜像名与点击即复制：
- 容器列表与 Compose 卡片只显示「源 + 版本」（如 `ghcr.io/wjma-git/dockerman:latest`），不再显示 `@sha256:…` 长摘要；完整引用保留在悬停提示与复制内容里
- 新增点击即复制文本：容器名称、镜像、容器 ID 与项目路径直接点文字就复制，没有图标也没有「复制」按钮；成功提示「复制成功」从指针位置向上飘起并逐渐淡出
- Compose 项目标题旁不再重复出现「强制更新」：左侧只保留状态标签（已是最新 / 有更新 / 未扫描 / 检查未知），更新动作统一走右侧按钮组；状态标签与「运行中」标签尺寸一致
- Compose 容器卡去掉与名称重复的服务名，镜像引用独占一行不再被截断

**v0.7.7** 表格铺满与对齐：
- 列宽改为「该列最长内容」的自然宽度，并按容器宽度等比收纳：整张表始终正好铺满卡片，页面不再出现横向滚动条
- 除首列左对齐外，其余列（含表头）全部居中；长句说明列改为居中折行
- 拖动分隔线不再把表格撑出容器：宽度从其余列按比例借还，总和恒等于容器宽；操作按钮列固定不压缩，避免按钮被裁切
- 双击分隔线恢复默认布局（清空该表的本地宽度记忆）

**v0.7.6** 表格重做：
- 列宽改为按该列最长内容自动取值，不再平均压缩；长句说明列按 420px 折行，避免单列撑出整屏横向滚动
- 表头分隔线可拖动调整列宽（像 Excel）：拖动时整表锁定列宽、松手写入本地存储，刷新后保留；双击分隔线恢复该列原宽
- 表格行支持点击选中，选中行底色与首列强调边条联动，容器/镜像/端口/数据卷/清理/任务记录统一生效
- 删除所有列表里的「展开」按钮与行内展开面板：内容已按最长宽度完整显示，复制仍可取完整值
- 定时任务页新增「任务总数 / 已启用 / 最近一次计划」三格统计，清理页改为点击类别行核对明细

**v0.7.5** 前端全量重设计：
- 全新设计系统：石墨底 + 单一强调色、8/10px 圆角、hairline 边框、无卡片阴影，正文字号 14px、控件高 32px
- 侧栏改为近黑导航轨（五套主题各自配套），顶栏改为 56px 面包屑「分区 / 页面」
- 表格重排：单元格顶部对齐、按词折行 + 省略号截断、复制值不再挤压按钮
- 容器列表合并为 7 列（名称/镜像、状态/健康、Compose、端口、创建时间、保护、操作），去掉重复的「详情」按钮（整行可点）
- 镜像列表把「使用情况」收敛为容器计数（悬停看名称），镜像 ID 显示 12 位短哈希，仓库/标签列加宽
- 仪表盘度量条、进度条、趋势采样说明与统计卡片同步下调字号与留白

**v0.7.4**：镜像页支持按标签移除与强制删除；清理会连带删除镜像；Compose 项目支持运行状态筛选；`:daily` 等移动标签不再被误判为不可变而跳过拉取。

**v0.7.3**：Compose 增加「清理」。除「删除」保留数据卷外，清理会停止并移除项目容器、项目网络、项目声明的命名数据卷和容器匿名卷，等价 `docker compose down --volumes --remove-orphans`；镜像、项目目录与 Compose 文件保留，宿主机 bind 挂载里的文件不会被删除。清理前需在确认框里二次确认，DockerMan 自身项目仍然禁用。

**v0.7.2**：Compose 编辑器与拉取行为。编辑器支持 Tab 缩进 2 空格、Shift+Tab 反缩进、Ctrl+K+C 注释或取消注释选中行，保存或点「对齐校验」时检查无 Tab 且缩进为 2 的倍数；Compose 更新与 pull 只拉取当前部署没用到的镜像引用，并且单源拉取，不再回落到其它镜像源。

**v0.7.1**：表格排版修正。单元格不再允许逐字断行，改成按词折行并抬高最小宽度，宽表在窄窗口内改为横向滚动而不是压窄列宽；容器列表合并「名称 / 镜像」与「状态 / 健康」，9 列收敛为 7 列，名称列恢复到可读宽度。

**v0.7.0**：整体视觉重做。导航改为深色侧栏并带当前项指示条，顶栏改为毛玻璃半透明，阴影分层为五档，卡片、按钮、输入、表格与对话框统一圆角与描边节奏；状态与健康徽标改为带圆点的胶囊，表格悬停行首列出现强调色边条，数字列启用等宽对齐。保留五套明暗主题、九个页面、缓存仪表盘与全部功能。

**v0.6.0**：所有主要列表统一为通栏 Compose 样式卡片；项目标题只显示名称，更新独立一列，精简冗余字段并加粗边框。项目内默认展开容器树，按容器展示名称、状态、镜像、端口和实时资源；执行窗与点击展开的日志窗并排放在容器树下方。保留排序与搜索、五套明暗主题、九个页面、缓存仪表盘、镜像源逐源测试、飞牛 Compose CLI 适配、无引用旧镜像回收和专用自身更新。

面向 Linux 单机 Docker 的中文 Web 管理器。单个 Go 进程同时提供前端静态资源与 `/api` 接口，管理**当前宿主机**的 Docker Engine；不在容器内运行 Docker daemon，也不是 Docker-in-Docker。

## 1. 项目定位与功能清单

固定侧边栏九个页面：

| 页面 | 作用 |
| --- | --- |
| 仪表盘 | 缓存快照与后台刷新、Docker 连接和镜像源/代理设置、运行容器占宿主机容量的进度条、空间占用与近期结果 |
| 定时任务 | 五段 cron 的创建/编辑/删除/启停/立即执行、执行记录与日志 |
| Compose 项目 | 通栏项目卡片、独立更新列与展开的容器树；逐容器信息及实时资源；容器树下方的执行窗与日志窗；发现、编辑 compose/.env、备份恢复、校验、部署与一键 pull→up |
| 容器 | 资源卡片、直接端口映射、详情、启停重启删除、日志 |
| 镜像 | 列表、真实容器引用数、详情、拉取、删除、远端更新扫描与检查周期 |
| 数据卷 | 列表、详情、创建、删除 |
| 端口 | Docker 容器端口映射视图与已知映射冲突提示 |
| 空间清理 | 按类别展开对象名称、ID、类型、大小、项目、状态和备注；确认 ID 名单后逐项复核并执行 |
| 通知设置 | 企业微信 Webhook 配置、测试、模拟、发送结果 |

另有单管理员的登录、首次初始化、修改密码入口；**没有注册入口**。

## 2. 快速开始

先在宿主机准备两个目录（`/opt/stacks` 与源码目录下的 `./data`，例：`sudo mkdir -p /opt/stacks && mkdir -p ./data`）。

### 方式 A：源码构建（默认）

在源码目录执行：

```bash
docker compose up -d --build
```

浏览器访问 `http://<宿主机IP>:10001`。`dockerman:local` 只是本地构建产生的镜像标签。

### 方式 B：使用 GHCR 预构建镜像

每次 push 到 `main` 会由 GitHub Actions 构建并发布多架构镜像（`linux/amd64`、`linux/arm64`）到私有仓库的 GHCR。私有镜像拉取前先登录（用具备 `read:packages` 权限的 GitHub PAT）：

```bash
echo <PAT> | docker login ghcr.io -u FJCPC-EDU --password-stdin
docker pull ghcr.io/fjcpc-edu/dockerman:latest
```

把 `compose.yaml` 的 `image:` 改为 `ghcr.io/fjcpc-edu/dockerman:latest`、删除 `build: .` 一行，再执行 `docker compose up -d`（不带 `--build`）。其余挂载（socket、`/opt/stacks`、`./data`）保持完全一致。

可用标签：`latest`（main 最新）、`main`（分支）、`v*`（版本 tag）、`sha-<commit>`（固定 commit）。镜像来自私有仓库，未登录或权限不足时拉取会返回未授权。

### 飞牛 fnOS：使用宿主 Docker CLI 配置

宿主 `/root/.docker/config.json` 中的 `HttpHeaders` 包含飞牛客户端请求头。确认该目录已存在后，将 [飞牛覆盖文件](compose.fnos.yaml) 与主文件组合使用：

```bash
docker compose -f compose.yaml -f compose.fnos.yaml up -d --build
```

覆盖文件只增加 `DOCKER_CONFIG=/run/docker-cli` 和 `/root/.docker:/run/docker-cli` 的只读目录挂载，缺目录时直接报错；不复制票据、不修改宿主配置、不输出请求头值。目录挂载可以跟随宿主原子替换配置文件。已有部署应把这两项加入自己的主服务配置，保留原数据目录、端口与同路径项目挂载。

此方案用于 **Compose Docker CLI**（关闭“拉取也使用所选应用镜像源”）。HTTP 更新扫描、逐源测试及 Go SDK 自身更新是独立链路，不读取飞牛请求头；测试结果中的“需鉴权”并不代表飞牛宿主原生拉取失败。

## 3. 首次初始化

- 一次性令牌在容器内 `/data/bootstrap-token`：`docker exec dockerman cat /data/bootstrap-token`。
- 也可用 `docker logs dockerman` 看启动输出。
- 密码至少 **6 个字符**；UTF-8 编码长度上限为 72。初始化、修改密码和前端表单使用相同规则；初始化失败会保留令牌，成功后删除令牌并关闭入口。
- 系统是单管理员模型，无注册入口，请保管好密码；忘记时需自行从 `/data` 的 SQLite 中处理。

## 4. Docker Socket 风险说明（设计取舍，不是疏忽）

挂载 `/var/run/docker.sock` 等价于把宿主机 Docker 守护进程的控制权交给容器，**等同于宿主机 root 级能力**：容器可创建特权容器、挂载宿主机任意目录、读取其他容器数据。给 socket 加 `:ro` 也**不构成** Docker API 的权限控制，管理员可编辑的 Compose 文件本身同样拥有强大的宿主机控制能力。

使用要求：

- 只在本机可信网络使用，**不要把 10001 端口暴露到公网**；
- 建议用宿主机防火墙限制 10001 端口的来源 IP；
- 需要公网访问时自行配置 HTTPS 反向代理与访问控制，并把 `DOCKERMAN_SECURE_COOKIES=true`；
- 部署**不加** `privileged`、不挂宿主机根目录、不开 Docker TCP 端口、不启用 host 网络/PID 命名空间。

这是为了「一个容器管好本机 Docker」这一明确目标所做的取舍，README 不把它宣传为只读接口或安全沙箱。

## 5. /opt/stacks 同路径挂载

Compose 文件是配置事实来源，容器内看到的路径必须和宿主机**完全一致**：

```
/opt/stacks:/opt/stacks
```

原因：执行 `docker compose -f` 时，Compose 里的相对 bind mount、`env_file`、build context 都按项目目录解析。若挂成 `/opt/stacks:/app/stacks`，CLI 会把 `./data` 解析到宿主机 `/app/stacks/...`（或容器内不存在的路径），指向错误位置甚至被拒绝。绝对 bind mount 的源路径由宿主机 daemon 解释，不能因为容器内看不到就改写。

更换根目录时，必须同时同步三处并保持绝对路径：`DOCKERMAN_COMPOSE_ROOT` 环境变量、`compose.yaml` 挂载的宿主机侧路径、容器内路径；三者一致后 `docker compose up -d --build` 重建。运行前确认该目录存在且有适当读写权限。

## 6. /data 持久化内容

源码目录下的 `./data:/data`（bind 挂载，不是命名卷）保存：

- SQLite：管理员账号、会话、定时任务、执行记录、审计、采样、通知配置、镜像扫描周期与应用镜像源/代理配置；
- 一次性初始化令牌 `bootstrap-token`（用后即删）。

Compose 配置备份位于 **Compose 根目录**的 `.dockerman-backups/<项目名>/`（默认 `/opt/stacks/.dockerman-backups/`），不在 `/data`。恢复仅恢复配置文件，与数据库、业务数据和运行状态恢复是不同操作。可靠的数据备份应在停止容器后复制完整 `./data`（包括可能存在的 SQLite/WAL 文件），项目源文件及其配置备份另行备份 `/opt/stacks`。

## 7. 保存 ≠ 部署

- 在线编辑 compose/.env 的「保存」只做校验、原子写文件并生成备份，**不会自动重启或部署服务**；要生效必须显式点「部署（up -d）」。
- `down` 只停止并移除项目容器/网络；默认保留数据卷、不删项目目录、不删 Compose 文件，不自动附加 `--volumes` / `--remove-orphans`。
- `update` = 先 `pull`，pull 成功后 `up -d --pull never`，避免二次拉取绕开已验证的路径；pull 失败不宣称更新成功，也不采用「先 down 再 up」制造停机。
- 更新成功后重新解析项目镜像并复查实际 ImageID，持久刷新更新状态；复查失败显示待检查，不把旧的“有更新”标记当新状态。随后仅回收该项目更新前的旧 ImageID，包含停止容器在内的任意引用均保留；不强制删除、不清理其他镜像或数据卷。回收失败记录警告，不撤销已成功启动的服务。
- 命令执行成功、服务启动成功、健康检查成功是三件不同的事，界面分开表达。
- 多个候选主文件并存时需在界面明确选择，不静默猜测；接管已有项目保留原项目名与文件组合。

## 8. 定时任务

- 标准**五段** cron 表达式（分 时 日 月 周），可设置时区，默认 `Asia/Shanghai`，界面展示当前调度时区与下次执行时间。
- 任务类型：启动/停止/重启容器、拉取镜像、更新 Compose 项目（pull→up -d）、按明确规则清理。
- 重启后自动恢复有效调度，**默认不补跑**停机期间错过的任务，避免积压的破坏性操作突然执行。
- 上次未完成的 `running` 记录，重启后标为 `interrupted`（结果待人工核对），绝不判为成功。
- 同一任务不允许重入；同一项目/容器的冲突操作（如同时部署与停止）互斥；手动执行与自动调度走同一套校验与限制。
- 定时清理默认排除数据卷。
- 所有长任务立即返回 `run_id`，前端轮询 `/api/runs/{id}` 读取状态与日志，不会一直无反馈。
- 不提供任意宿主机 Shell 命令执行。

## 9. 数据真实性边界

- 所有数字来自 Docker Engine / SQLite，没有真实数据就返回空数组、`available:false` 或 `null`，不虚构、不填 0。
- 仪表盘统计是「**运行容器合计占宿主机容量**」：CPU 使用核数 / 宿主机逻辑核数、容器内存合计 / 宿主机总内存。不是所有宿主机进程的整体使用率；网络和 IO 只显示累计数据量。分母或采样缺失显示未知。
- 端口视图只覆盖 **Docker 容器端口映射**，不覆盖宿主机所有进程的监听端口；停止容器的配置映射不算正在监听；冲突提示只基于已知映射，不保证整机端口绝对可用。
- 磁盘占用是 **Docker 存储占用**，不是整盘已用/可用；「可回收」为估算，共享镜像层不可简单相加后当作准确占用或准确释放。
- 没有远程摘要校验时不显示「有更新」；无法获得的数据展示「不可用/未知」。

## 10. 企业微信通知

- 只接受官方 HTTPS 地址 `https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...`，校验 scheme/host/path/port/key，禁止非预期重定向与任意 URL 请求。
- 由 Go 后端发送，前端不直接调用企业微信接口；网络超时、发送限流、事件去重齐备。
- **同时检查 HTTP 状态与响应体 `errcode`**：HTTP 200 也可能业务失败，只有业务成功才记成功。
- 有限退避重试仅对 `429` / `5xx` / `errcode 45009`（限流）；鉴权错误、无效地址等不可重试错误不无限重试。
- 界面只显示**掩码地址**；留空或含掩码时保留旧密钥，不会把掩码存成真实地址；密钥/完整 URL/密码不进普通日志、错误详情或通知。
- 通知失败单独记录，不改变 Docker 操作本身的成功/失败结果。
- 提供四种模拟测试：`success` / `business_error` / `timeout` / `rate_limit`；没有真实凭据时用模拟 HTTP 响应验证四条路径，不虚构真实群内发送成功。

## 11. 健康检查

| 端点 | 含义 | 是否需要登录 |
| --- | --- | --- |
| `GET /api/health` | 应用存活，返回 `{"status":"alive"}` | 否 |
| `GET /api/health/ready` | 后端可用状态，返回 `{"status":"ready"\|"degraded","docker":bool}` | 否 |

Dockerfile 与 compose.yaml 的 healthcheck 都指向 `/api/health`（只判断进程存活）。`/api/health/ready` 才检查 Docker 后端；Docker 不可用时界面显示「连接断开」并给出原因，而不是展示假数据或把断开当成全 0。

## 12. 空间清理

按确认弹窗里的**对象 ID 清单**逐项复核并删除：停止容器、悬空镜像、未使用镜像、构建缓存、未使用网络、未使用数据卷。每项日志记录成功删除的对象 ID；类别重叠时按对象 ID 只计一次。

- 执行前展示候选对象与规则/范围；底层不支持精确候选时明确说明估算限制，不编造「绝对安全」预览。
- 执行前重新检查引用关系与运行状态（含**已停止容器**对卷的引用），保留被引用资源，保护 dockerman 自身。
- **未使用数据卷默认不勾选、单独强确认**，定时清理默认排除；删卷提示数据不可恢复。
- 停止容器的可写层可能含数据，确认界面说明影响；区分「预计释放」与「实际释放」，逐项展示部分成功与失败原因并保存执行记录。
- 不直接删除 Docker 存储目录、不清空宿主机文件、不截断容器日志。

## 13. 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `DOCKER_HOST` | `unix:///var/run/docker.sock` | Docker Engine 地址，走本地 socket，不开 TCP |
| `DOCKERMAN_DATA_DIR` | `/data` | SQLite 与初始化令牌的持久化目录 |
| `DOCKERMAN_COMPOSE_ROOT` | `/opt/stacks` | Compose 项目根目录，**必须绝对路径**，且与挂载两侧一致 |
| `DOCKERMAN_ADDR` | `:10001` | HTTP 监听地址 |
| `DOCKERMAN_SECURE_COOKIES` | `false` | 会话 Cookie 的 `Secure` 标记；HTTPS 反向代理时设 `true` |
| `TZ` | `Asia/Shanghai` | 容器时区，同时是定时任务默认时区来源 |

`compose.yaml` 不设置任何 `environment`，以上取值全部走程序默认值；需要覆盖时再在 `compose.yaml` 里显式添加 `environment`（时区可从宿主机 `TZ` 或镜像默认值获得）。

## 14. 本地开发

需要 **Go 1.23 + Node 20**。

```bash
cd web && npm ci && npm run build   # tsc --noEmit && vite build，产物到 ../internal/frontend/dist
cd ..
go build ./...                     # 前端靠 internal/frontend/embed.go 的 go:embed all:dist 嵌入
go test ./...
```

`npm run build` 必须先跑一次，否则 `go:embed all:dist` 没有可嵌入内容。前端 dev 模式：

```bash
cd web && npm run dev
```

`web/vite.config.ts` 已把 `/api` 代理到 `127.0.0.1:10001`，先启动 Go 后端再开 dev server 即可联调。

## 15. 验证脚本

```powershell
powershell -ExecutionPolicy Bypass -File scripts/verify.ps1
```

脚本按「能跑就跑、不能跑就明确跳过」执行：`go build ./...`、`go test ./... -count=1`、`npx tsc --noEmit`、`npx vite build`（构建到 `internal/frontend/dist`）、`docker compose config -q`、`internal/frontend/dist/index.html` 非空检查，并汇总每项的 PASS/FAIL/SKIP，任一 FAIL 退出码 1。`go mod tidy` 会改 `go.mod`/`go.sum`，默认跳过并提示，只有显式加 `-AllowTidy` 才执行。

## 更新 DockerMan 自身

登录后打开右上角 **账户与关于 → 检查更新**，默认检查 `ghcr.io/fjcpc-edu/dockerman:latest`。检查只读取注册表元数据，不拉取镜像、不重建容器；比较当前运行容器的实际 ImageID 与远端对应架构的 config digest，有更新才允许确认。修改目标或凭据后必须重新检查；失败显示未知，不当作最新。私有镜像的一次性凭据只在本轮检查/更新使用，提交或关闭即清除，不保存到数据库或浏览器存储；只发给原仓库 HTTPS 与受限认证端点，不发给第三方镜像源。

- 确认时服务端再次检查目标与运行身份，变化或同镜像则拒绝执行。按核验成功镜像源的固定 manifest/index digest 拉取，并核对实际 ImageID，再启动独立的 `dockerman-self-update` 助手。
- 助手在旧进程之外替换自身容器，保留现有真实数据挂载、端口、环境、重启策略和网络；不是重新套用示例部署文件。
- 原容器保留为临时回滚副本；新容器健康后才删除旧容器，并检查回收无引用的旧镜像，失败则恢复旧容器。仍被其他容器引用的镜像与所有数据卷保留；清理警告不回滚已健康的新版本。
- 界面会短暂断开；执行记录“助手已接手”不表示更新完成。界面核验应用与 Docker 就绪、助手结束，并要求运行的实际 ImageID 命中已检查的目标镜像；仅重建容器或版本文字变化不算成功。
- 自动更新支持 Linux、本机 Unix socket、持久数据挂载与已启用的容器 healthcheck；其他运行方式在账户面板显示具体原因。
- 自身更新与空间清理互斥，助手和回滚副本受保护。Docker daemon 或助手被强制终止时，保留的副本可能需要人工恢复；此回滚不撤销已经写入的数据迁移。

老版本没有该接口时，先部署一次 v0.2.0 镜像；后续使用上述入口。部署与回归验证步骤见 [验证脚本](scripts/verify.ps1)。

## 16. 主题、更新检查与镜像源

- 右上角选择 Ocean、GitHub、Nord、Dracula、Solarized 配色和浅色 / 暗色 / 跟随系统。主题只在当前浏览器持久化，不保存账号或密码；正文 17px，辅助文字至少 13px。
- 仪表盘由服务端单个后台采样器每 20 秒刷新，重复访问立即返回缓存。浏览器按站点和实际用户名隔离五分钟快照，显示缓存时间并继续调用鉴权 API；退出或 401 清除缓存。刚启动且没有快照时仍需一次真实采集。
- 镜像页“扫描更新”只检查远端，不自动拉取或重建。默认每 60 分钟，可设置 1–10080 分钟或暂停；重启不补跑积压扫描。
- 检查比较当前平台的真实 OCI/Docker config digest 与本地实际 ImageID。容器引用按 ImageID 统计，包含已停止容器；同名 tag 指到新镜像不等于旧容器已更新。
- Compose 镜像列表由实际选定文件的 `docker compose config --images` 解析，含 `.env`、覆盖文件和 profile；任一镜像有更新就在项目名称旁显示更新标签。点击走原有确认、pull→up 和执行日志。自身项目使用账户面板专用更新，避免普通 Compose 操作中断管理器。
- 私有注册表缺少凭据、远端访问失败或摘要异常显示未知；固定 digest 不跟踪可变 tag，无 tag 镜像单独标记。单纯 pull 不重建旧容器，仍可能提示项目待更新。
- “Docker 连接 → 镜像源与代理”可选择 Docker Hub / GHCR 预设或自定义地址。列表参考 [Docker Hub 监控](https://status.anye.xyz/) 与 [GHCR 监控](https://status.anye.xyz/ghcr)，第三方源状态不代表长期可用保证。
- 设置弹窗右上角“测试”使用当前草稿代理逐个检查预设、自定义和已显示的 daemon 镜像源，返回可用 / 连接失败 / 需鉴权 / 未知及耗时。最多 64 项、4 并发、每源 10 秒，不保存草稿、不下载镜像、不回退到其他源掩盖失败；测试仅证明公开 manifest HTTP 路径，不代表 daemon 实际拉取能力。
- 这些是 **DockerMan 应用配置**：HTTP 代理用于注册表元数据检查；镜像拉取由 Docker daemon 发请求，使用选定镜像源并核验后回标原引用，失败可尝试后续源。应用代理不会自动变成 daemon 全局代理；daemon 的镜像源/代理只读，此页面不改宿主机配置、不重启 Docker。
- Compose 每个项目卡片底部直接展示一行 CPU、内存、累计网络/IO；按实际 Compose 项目标签汇总，不需点击选中项目。仅运行中容器采样，最多 4 并发，整轮结束后 3 秒继续；失败保留并标注同一容器集合的完整旧快照，容器停止或替换时不沿用不匹配的旧值。离开页面停止续轮，旧 HTTP 请求自然收尾后再开始新轮次，避免叠加请求。
- 卡片工具栏显示排序字段与升降序，支持恢复原始顺序；数字按数值、名称按自然顺序（例如 app2 在 app10 前）排序，未知值始终排末尾。搜索、筛选、分页和危险操作确认保持可用。端口页只隐藏 IPv6 绑定，不修改 Docker 的端口配置。
- 清理对象列表是预览快照，不是执行时冻结名单。执行时重新检查引用；类别重叠的镜像只会实际回收一次，大小可能包含共享层或未知值。

## 17. 已知边界

- 容器实时日志前端采用轮询 `GET /api/containers/{id}/logs`；后端同时提供 SSE `GET /api/containers/{id}/stream`，当前界面未切到 SSE。
- 不执行任意宿主机 Shell 命令；Compose CLI 用 `exec.CommandContext` 加独立参数数组，不拼 `sh -c`。
- 不提供多租户、注册、复杂 RBAC、多主机管理、K8s/Swarm、插件市场、浏览器内终端。
- 路径检查只保护 DockerMan 自身的文件读写，不构成 Docker 管理权限隔离；能编辑 Compose 就能影响宿主机，请只给可信管理员使用。
- 未连接 Docker、缺少企业微信真实凭据或缺少网络时的外部集成行为，以界面显示的连接断开/模拟结果为准，不宣称已实测通过。
