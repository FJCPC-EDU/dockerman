# dockerman 前端 API 契约（实现以此为准）

所有接口在 `/api` 下。除 `auth.*` 外均需登录会话（Cookie 自动携带）。
写操作（POST/PUT/DELETE/PATCH）必须带请求头 `X-CSRF-Token`，值来自 `auth.status` 返回的 `csrf`。
GET 不需要 CSRF。未登录返回 401 `{"error":"未登录","code":"unauthorized"}`；CSRF 失败返回 403。
错误统一 `{"error":"可读原因","code":"可选"}` + 对应 HTTP 状态码。所有数据为真实 Docker/SQLite 数据。
时间字段为 Unix 秒（整数）。布尔用 true/false。数值缺失用 `null`，不虚构。

Go 1.22+ ServeMux 路径参数用 `{name}`；前端拼接 URL 时对路径段做 `encodeURIComponent`。

## 认证
- `POST /api/auth/status` → `{initialized, authenticated, csrf, username}`（username 仅已登录时返回实际管理员名）
- `POST /api/auth/init` body `{token, username, password}` → `{ok:true}`（一次性令牌，密码至少6个字符、UTF-8 长度上限72）
- `POST /api/auth/login` body `{username, password}` → `{ok:true, csrf}`
- `POST /api/auth/logout` → `{ok:true}`
- `POST /api/auth/password` body `{old,new}` → `{ok:true}`

## 仪表盘
- `GET /api/dashboard` →
```
{
  docker: {connected:bool, version:string, api_version:string, host:string, os:string, arch:string, error:string,
           host_cpus:number, host_mem_bytes:number},
  containers: {total, running, stopped, paused, abnormal},   // 整数
  images:number, volumes:number, projects:number,
  stats: {available:bool, cpu_percent:number|null, mem_bytes:number|null, mem_limit:number|null,
          net_rx:number, net_tx:number, io_read:number, io_write:number,
          host_cpu_percent:number|null, host_mem_percent:number|null, cpu_cores_used:number|null,
          host_cpus:number|null, host_mem_bytes:number|null,
          scope:"运行容器合计占宿主机容量（非宿主机所有进程）"},
  disk: {available:bool, images_bytes, containers_bytes, volumes_bytes, build_cache_bytes,
         reclaimable_bytes, note:"Docker 存储占用（非宿主机整个磁盘）"},
  samples: [ {at,running,cpu,mem,net_rx,net_tx,io_r,io_w} ],  // 真实采样，可能为空数组
  recent_ops: [ {at,actor,action,target,result} ],
  recent_runs: [ Run ], failed_runs: [ Run ],
  events: [ {time,type,action,name} ],
  generated_at:number, refreshing:bool, cached:bool, cache_age_seconds:number, refresh_error:string
}
```
服务端每 20 秒后台刷新；有缓存时请求直接返回，不重复采集 Docker。`cache_age_seconds` 是秒数，可带小数；Docker 断连保留旧值但明确标注断连及旧生成时间。`recent_runs` / `failed_runs` 的 `log` 为空，详细日志读取单条 run；浏览器快照按 origin＋用户名隔离，退出与 401 清除。

`Run` = `{id, task_id:number|null, source, kind, target, status, started, finished:number|null, error, log}`。
status 取值：`running|success|failure|canceled|interrupted`。

## 定时任务
- `GET /api/tasks` → `{tasks:[Task], tz_default:"Asia/Shanghai"}`
  `Task` = `{id,name,kind,target,cron,tz,enabled,options:object,created_at,next_run:number|null,describe:string}`
- `GET /api/tasks/options` → `{kinds:[{value,label,target_label,needs_target}], cron_presets:[{value,label}], cleanup_categories:[{value,label,default:bool}], tz_default}`
  kinds: `container_start|container_stop|container_restart|image_pull|compose_update|cleanup`
- `GET /api/tasks/cron/describe?expr=&tz=` → `{valid:bool, describe:string, next:number|null, error:string}`
- `POST /api/tasks` body `{name,kind,target,cron,tz,enabled,options:object}` → `{task:Task}`（cron 五段校验；cleanup 的 options.categories 数组；默认不含 volumes）
- `PUT /api/tasks/{id}` 同上 body → `{task:Task}`
- `POST /api/tasks/{id}/toggle` → `{enabled:bool}`
- `POST /api/tasks/{id}/run` → `{run_id:number}`（立即执行，走相同业务逻辑）
- `DELETE /api/tasks/{id}` → `{ok:true}`
- `GET /api/runs?task_id=&limit=` → `{runs:[Run]}`
- `GET /api/runs/{id}` → `Run`（含 log；运行中前端每 ~1s 轮询）
- `POST /api/runs/{id}/cancel` → `{ok:true}`（仅运行中有效）

## Compose
`dir` 为项目目录名（相对根，URL 编码）。
- `GET /api/compose/projects` → `{root:string, projects:[Project]}`
- `POST /api/compose/projects` body `{name,content?}` → `{project:Project}`；创建根目录下一级项目并写 Compose YAML
  `Project` = `{dir,path,files:Files,services:number,status,issue,last_op,running,total}`
  `Files` = `{mains:[],overrides:[],selected:[],profile:[],project:string}`
  status: `running|stopped|partial|unknown|needs_selection|error`
- `POST /api/compose/scan` → 同 GET（手动重新扫描）
- `GET /api/compose/projects/{dir}` → `{project:Project, services:[{name,image,state,status}]}`
- `POST /api/compose/projects/{dir}/configure` body `Files` → `{files:Files}`（确认文件组合/项目名/profiles）
- `GET /api/compose/projects/{dir}/files` → `{files:[{name,size,modified,sensitive}]}`
- `GET /api/compose/projects/{dir}/file?name=&reveal=1` → `FileView` = `{name,content,hash,modified,size,sensitive}`（.env 默认 content 隐藏文本）
- `PUT /api/compose/projects/{dir}/file` body `{name,content,baseHash}` → `{hash,backup}`（保存≠部署）
- `GET /api/compose/projects/{dir}/backups` → `{backups:[string]}`
- `POST /api/compose/projects/{dir}/restore` body `{backup}` → `{ok:true}`
- `POST /api/compose/projects/{dir}/op` body `{op, tail?:number, confirm?:boolean}` → `{run_id:number}`；clean/delete 要求 confirm=true，delete 在 Compose 资源清理任务成功后移除项目目录。clean 保留项目配置目录。
  op: `config|up|start|stop|restart|pull|update|down|clean|delete|ps|logs`
  （up=部署 `up -d`；update=先 pull 再 `up -d --pull never`，成功后重查并持久刷新镜像更新状态，再非强制回收无引用的旧 ImageID；复查/回收失败写警告而不回滚成功部署；down 默认保留卷）
- `GET /api/compose/projects/{dir}/logs?tail=` → `{text:string}`（命令失败返回非2xx，即使已有部分输出）
- `GET /api/compose/projects/{dir}/ps` → `{services:[{name,image,state,status}],text:string}`（真实 `ps --all --format json`，兼容 JSON 数组和逐行 JSON）

## MCP 设置
- `GET /api/mcp/settings` → `{enabled:boolean}`（未配置默认 true）
- `PUT /api/mcp/settings` body `{enabled:boolean}` → `{enabled:boolean}`
- `GET /api/mcp/tools` → `{tools:[{name,description,example}]}`（与 stdio MCP 工具目录共享 manifest）

## 宿主机挂载目录文件
- `GET /api/host/files?path=` → `{root,path,entries:[{name,path,is_dir,size}]}`
- `GET /api/host/file?path=` 下载；`POST /api/host/files/upload` multipart 字段 `path` 与 `file`
- 访问根限定在已挂载的 Compose 根目录；宿主机 `/` 和其他未挂载目录不在容器可见范围。

## 容器
- `GET /api/containers` → `{connected:bool, error:string, containers:[ContainerRow]}`；`?size=1` 附带 `size_rw` 容器可写层容量
  `ContainerRow` = `{id,short_id,name,image,image_id,state,status,health,created,project,service,ports:PortRow[],protected:bool}`
- `GET /api/containers/{id}` → `{detail:{id,name,image,state,status,health,created,command}, mounts:[], networks:{}, ports:[], labels:{}, restart_policy:{}, env:[{key,value_masked}], compose_project:string, protected:bool}`
- `POST /api/containers/{id}/op` body `{op, force?:bool}` → `{ok:true, error:string}`（op: `start|stop|restart|remove`；运行中删除需 force=true 或先停止）
- `GET /api/containers/{id}/logs?tail=&timestamps=` → `{lines:[string]}`（非流式，尾部若干行）
- `GET /api/containers/{id}/stream?tail=&timestamps=` → SSE `text/event-stream`（每行 `data: <文本>\n\n`；跟随日志，断开由浏览器控制）
- `GET /api/containers/{id}/stats` → `{cpu_percent, mem_bytes, mem_limit, net_rx, net_tx, io_read, io_write, available:bool}`

## 镜像
- `GET /api/images` → `{connected, error, images:[{id,short_id,repo_tags:[],size,created,dangling,used,containers}]}`
- `GET /api/images/{id}` → `{detail:{...}, containers:[{id,name}], labels:{}}`
- `POST /api/images/pull` body `{ref}` → `{run_id:number}`（真实进度写日志）
- `DELETE /api/images/{id}?force=&expected_image_id=` → `{deleted:[{untagged,deleted}], error:string}`；按标签移除时前端传入列表中的镜像 ID，若标签在确认期间已指向别的镜像则返回冲突错误；被容器使用镜像的最后一个标签受保护。
- 镜像的 `used` / `containers` 按全部实际容器的 `ImageID` 关联（含停止容器），不依赖 Engine 镜像列表里可能为 -1 的 Containers 字段，也不按同名 tag 猜测。
- `GET /api/images/updates` → `{settings:{enabled:bool,interval_minutes:number},scanning:bool,started_at:number|null,last_scan_at:number|null,next_scan_at:number|null,results:[ImageUpdate],error:string}`。
- `ImageUpdate` = `{ref,image_id,remote_image_id,update_available:bool|null,status,checked_at:number,error}`；`ref` 是规范化全限定引用或无 tag 镜像 ID，`status` 为 `current|update|unknown|pinned|untagged|missing`。比较当前平台 config digest，未知不是无更新；仍运行旧 ImageID 的容器在单纯 pull 后保持待更新；更新检查状态中已移除标签/已换 ImageID 的缓存结果会被过滤，Compose 配置里缺少本地镜像的引用标为 missing，不查询注册表。
- `POST /api/images/scan` → HTTP202 `{run_id:number}`（只检查，不部署；已有扫描返回409）。
- `PUT /api/images/scan-settings` body `{enabled:bool,interval_minutes:number}` → `{settings:{enabled,interval_minutes}}`；默认 true / 60，分钟整数范围 1–10080。
- `GET /api/compose/updates` → `{projects:[{dir,update_available:bool|null,images:[ImageUpdate],error}],last_scan_at,next_scan_at,scanning}`；复用同次镜像结果与实际 `compose config --images` 解析的选定文件/覆盖/Profile；任一 true 标记更新，未解析或未知返回 null。

## Docker 镜像源 / 应用代理
- `GET /api/docker/settings` → `{config:RegistrySettings,catalog:{docker_hub:[{name,url}],ghcr:[{name,url}]},daemon:{registry_mirrors:[],http_proxy,https_proxy,no_proxy},scope:string}`。
- `RegistrySettings` = `{docker_hub_mirrors:string[],ghcr_mirrors:string[],proxy_url:string,no_proxy:string,use_mirrors:bool}`。
- `PUT /api/docker/settings` body `{config:RegistrySettings}` 或直接 `RegistrySettings` → 同 GET；先校验后持久化，错误非2xx、原设置保留。
- `POST /api/docker/settings/test` body `{config:RegistrySettings,targets:[{registry:"docker_hub"|"ghcr",url:string}]}` → `{results:[{registry,url,status,available:bool,duration_ms:number,detail:string}]}`；status 为 `available|unavailable|auth_required|unknown`。需登录与 CSRF，非法草稿返回400且零请求；取消/总超时可返回完整有序的部分结果。最多64目标、4并发、每目标10秒，同 registry＋规范化URL 去重真实请求并按输入顺序回填。只验证固定公开 manifest，草稿不保存、不回退、不下载 blob、不加载 Docker CLI 请求头。
- URL 仅 HTTP(S)，禁凭据/query/fragment；代理只允许根路径，NO_PROXY 支持域名、IP、CIDR和端口。每类来源最多16个。
- 应用代理只影响注册表 HTTP 检查；原生镜像拉取由 daemon 发请求，镜像源拉取核验后回标原引用。daemon 全局镜像源/代理只读，不修改或重启宿主机 Docker。第三方目录来源状态不是可用性承诺。

## 数据卷
- `GET /api/volumes` → `{connected,error,volumes:[{name,driver,mountpoint,created,labels,ref_count,size,size_unknown:bool,used_by:[string]}]}`
- `GET /api/volumes/{name}` → `{detail:{...}, used_by:[{id,name,state}]}`
- `POST /api/volumes` body `{name,driver,labels}` → `{ok:true,error:string}`
- `DELETE /api/volumes/{name}?force=` → `{ok:true,error:string}`（删除前重新检查引用）

## 端口
- `GET /api/ports` → `{connected,error,port_rows:[PortRow], note:"仅 Docker 容器端口视图，不覆盖宿主机所有进程"}`
  `PortRow` = `{container_id,container_name,project,service,state,host_ip,host_port,container_port,protocol,kind,conflict:bool,conflict_with:string}`
  kind: `published|exposed|config`；停止容器 kind=config 且 host_port 可能为 0。

## 空间清理
- `GET /api/cleanup/preview` → `{disk:{...同仪表盘disk}, categories:[{value,label,default:bool,candidates:number,estimate_bytes,precise:bool,note:string,available:bool,objects:[CleanupObject]}], warning:string}`。
  `CleanupObject` = `{id,name,type,size:number|null,project,state,note}`；类别读取失败 `available:false`，未知大小为 null，不用0伪装。
  清理类别 value: `containers|dangling_images|unused_images|build_cache|networks|volumes`；volumes 默认 false。明细为预览，执行按所选类别重新检查；未使用镜像和悬空镜像可能重叠但实际回收一次。
- `POST /api/cleanup/run` body `{categories:[string],targets:[{category:string,id:string}]}` → `{run_id:number}`。必须传确认清单，缺失或 null 返回 400，空数组不删除对象。仅执行与新预览的交集，按类型和 ID 去重。卷使用 Docker 卷名作为 ID。定时任务在开始时生成一次清单。
- 清理页体积展示只使用 MB / GB（1024 进位）：小于 1 MiB 显示 `1 MB`，1–1024 MiB 显示两位小数 MB，超过 1024 MiB 显示两位小数 GB；未知仍显示“未知”。覆盖预览总量、对象/镜像大小与执行日志/实际回收量。接口数值仍为字节。

## 通知设置
- `GET /api/notify` → `{config:{enabled,url_masked,configured,events,pref,instance,test_mode}, results:[Result]}`
  `Result` = `{ok,status,detail,at,masked_url}`
- `PUT /api/notify` body `{enabled,url?,events,pref,instance,test_mode}` → `{ok:true,error:string}`（url 为空或含 `****` 保留旧密钥）
- `POST /api/notify/test` → `Result`
- `POST /api/notify/simulate` body `{kind}`（kind: `success|business_error|timeout|rate_limit`）→ `Result`

## 健康检查（无需登录）
- `GET /api/health` → `{status:"alive",version:string,commit:string}`（应用存活与构建身份）
- `GET /api/health/ready` → `{status:"ready"|"degraded", docker:bool}`（Docker 后端可用状态）

## 通用执行状态轮询
所有返回 `run_id` 的操作：`GET /api/runs/{run_id}` 读取状态与日志，直到 status 非 `running`。自身更新的执行记录只覆盖镜像拉取与助手交接，完成还需核验下面的系统状态。

## 账户面板 / 自身更新
- `GET /api/system` → `{version:string,commit:string,self_update:{available:bool,current_image:string,current_image_id?:string,container_id?:string,container_name:string,reason:string}}`。该查询不修改容器；活动助手返回 available=false，已退出助手保留日志。
- `POST /api/system/update/check` body `{image:string,registry_username?:string,registry_password?:string}` → `{image:string,container_id:string,current_image_id:string,remote_image_id:string,update_available:bool,checked_at:number}`。只检查自身与对应架构的注册表元数据，不拉取、不启动任务、不修改容器。检查失败返回非200错误，不能解释为无更新；available 表示安全更新能力，不表示有新镜像。原源不可达时仅能证明实际读取镜像源的内容，不能宣称原仓库已是最新。
- `POST /api/system/update` body `{image:string,registry_username?:string,registry_password?:string,expected_container_id?:string,expected_current_image_id?:string,expected_remote_image_id?:string}` → HTTP202 `{run_id:number,restarting:true}`。服务端始终再次检查，只替换已确认的 DockerMan 自身；同镜像或检查身份变化返回409，检查失败返回502，不拉取或重建。前端携带三项检查ID；省略期望ID的旧调用仍会执行服务端检查。拉取固定镜像源摘要并核验实际 ImageID；一次性凭据不写入执行参数或数据库，仅发送原仓库HTTPS与受限认证域，不转发给第三方源。
- 前端持续读取 `/api/health`、`/api/health/ready`、`/api/system` 和对应执行记录。只有服务与 Docker 就绪、助手已结束且实际 ImageID 命中已检查的目标，才确认完成；仅版本文字或容器ID变化不够。回执缺失与短暂断线保持待核验，不重复提交。
