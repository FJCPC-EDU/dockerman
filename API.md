# dockerman 前端 API 契约（实现以此为准）

所有接口在 `/api` 下。除 `auth.*` 外均需登录会话（Cookie 自动携带）。
写操作（POST/PUT/DELETE/PATCH）必须带请求头 `X-CSRF-Token`，值来自 `auth.status` 返回的 `csrf`。
GET 不需要 CSRF。未登录返回 401 `{"error":"未登录","code":"unauthorized"}`；CSRF 失败返回 403。
错误统一 `{"error":"可读原因","code":"可选"}` + 对应 HTTP 状态码。所有数据为真实 Docker/SQLite 数据。
时间字段为 Unix 秒（整数）。布尔用 true/false。数值缺失用 `null`，不虚构。

Go 1.22+ ServeMux 路径参数用 `{name}`；前端拼接 URL 时对路径段做 `encodeURIComponent`。

## 认证
- `POST /api/auth/status` → `{initialized, authenticated, csrf}`
- `POST /api/auth/init` body `{token, username, password}` → `{ok:true}`（一次性令牌，密码≥10）
- `POST /api/auth/login` body `{username, password}` → `{ok:true, csrf}`
- `POST /api/auth/logout` → `{ok:true}`
- `POST /api/auth/password` body `{old,new}` → `{ok:true}`

## 仪表盘
- `GET /api/dashboard` →
```
{
  docker: {connected:bool, version:string, api_version:string, host:string, os:string, arch:string, error:string},
  containers: {total, running, stopped, paused, abnormal},   // 整数
  images:number, volumes:number, projects:number,
  stats: {available:bool, cpu_percent:number|null, mem_bytes:number|null, mem_limit:number|null,
          net_rx:number, net_tx:number, io_read:number, io_write:number,
          scope:"运行容器合计（非宿主机整体使用率）"},
  disk: {available:bool, images_bytes, containers_bytes, volumes_bytes, build_cache_bytes,
         reclaimable_bytes, note:"Docker 存储占用（非宿主机整个磁盘）"},
  samples: [ {at,running,cpu,mem,net_rx,net_tx,io_r,io_w} ],  // 真实采样，可能为空数组
  recent_ops: [ {at,actor,action,target,result} ],
  recent_runs: [ Run ], failed_runs: [ Run ],
  events: [ {time,type,action,name} ],
  generated_at:number
}
```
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
- `POST /api/compose/projects/{dir}/op` body `{op, tail?:number}` → `{run_id:number}`
  op: `config|up|start|stop|restart|pull|update|down|ps|logs`
  （up=部署 `up -d`；update=先 pull 再 up -d；down 默认保留卷）
- `GET /api/compose/projects/{dir}/logs?tail=` → `{text:string}`

## 容器
- `GET /api/containers` → `{connected:bool, error:string, containers:[ContainerRow]}`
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
- `DELETE /api/images/{id}?force=` → `{deleted:[{untagged,deleted}], error:string}`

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
- `GET /api/cleanup/preview` → `{disk:{...同仪表盘disk}, categories:[{value,label,default:bool,candidates:number,estimate_bytes,precise:bool,note:string}], warning:string}`
  清理类别 value: `containers|dangling_images|unused_images|build_cache|networks|volumes`；volumes 默认 false。
- `POST /api/cleanup/run` body `{categories:[string]}` → `{run_id:number}`（精确按确认类别执行，不扩大为全局 prune）

## 通知设置
- `GET /api/notify` → `{config:{enabled,url_masked,configured,events,pref,instance,test_mode}, results:[Result]}`
  `Result` = `{ok,status,detail,at,masked_url}`
- `PUT /api/notify` body `{enabled,url?,events,pref,instance,test_mode}` → `{ok:true,error:string}`（url 为空或含 `****` 保留旧密钥）
- `POST /api/notify/test` → `Result`
- `POST /api/notify/simulate` body `{kind}`（kind: `success|business_error|timeout|rate_limit`）→ `Result`

## 健康检查（无需登录）
- `GET /api/health` → `{status:"alive"}`（应用存活）
- `GET /api/health/ready` → `{status:"ready"|"degraded", docker:bool}`（Docker 后端可用状态）

## 通用执行状态轮询
所有返回 `run_id` 的操作：`GET /api/runs/{run_id}` 读取状态与日志，直到 status 非 `running`。
