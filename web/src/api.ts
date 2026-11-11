import type { 容器, 镜像, 卷, 网络, 编排项目, 总览, 设置, 健康, 拉取进度, 导航项, 定时任务 } from './types'

// 认证令牌:登录成功后存 localStorage,随每个 /api 请求发送。
// 默认关闭认证时为空字符串,中间件完全放行(自动迭代/E2E 链路零改动)。
let 认证令牌 = localStorage.getItem('dockerman_token') || ''
export function 设认证令牌(令牌: string) {
  认证令牌 = 令牌
  if (令牌) localStorage.setItem('dockerman_token', 令牌)
  else localStorage.removeItem('dockerman_token')
}
export function 取认证令牌() { return 认证令牌 }

async function 请求<T>(路径: string, 选项?: RequestInit): Promise<T> {
  const 头: Record<string, string> = { 'Content-Type': 'application/json', ...(选项?.headers as Record<string, string> | undefined) }
  if (认证令牌) 头['Authorization'] = 'Bearer ' + 认证令牌
  const 响应 = await fetch(`/api${路径}`, {
    ...选项,
    headers: 头,
  })
  const 文本 = await 响应.text()
  let 数据: unknown = null
  if (文本) {
    try { 数据 = JSON.parse(文本) } catch { 数据 = 文本 }
  }
  if (响应.status === 401) {
    window.dispatchEvent(new Event('dockerman:unauthorized'))
  }
  if (!响应.ok) {
    const 消息 = (数据 as { error?: string } | null)?.error || `请求失败(${响应.status})`
    throw new Error(消息)
  }
  return 数据 as T
}

export const api = {
  认证状态: () => 请求<{ enabled: boolean; username: string; hasPassword: boolean }>('/auth/status'),
  登录: (username: string, password: string) =>
    请求<{ token: string; username: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ username, password }) }),
  登出: () => 请求<{ message: string }>('/auth/logout', { method: 'POST' }),
  当前用户: () => 请求<{ username: string; enabled: boolean }>('/auth/me'),
  改密码: (oldPassword: string, newPassword: string) =>
    请求<{ message: string; token: string }>('/auth/change-password', { method: 'POST', body: JSON.stringify({ oldPassword, newPassword }) }),
  改用户名: (newUsername: string, password: string) =>
    请求<{ message: string; token: string; username: string }>('/auth/change-username', { method: 'POST', body: JSON.stringify({ newUsername, password }) }),
  读认证配置: () => 请求<{ enabled: boolean; username: string; hasPassword: boolean }>('/auth/config'),
  写认证配置: (data: { enabled: boolean; username?: string; password?: string }) =>
    请求<{ message: string; token?: string; username?: string }>('/auth/config', { method: 'POST', body: JSON.stringify(data) }),
  健康: () => 请求<健康>('/health'),
  总览: () => 请求<总览>('/overview'),
  系统信息: () => 请求<{
    serverVersion: string; apiVersion: string; engineVersion: string; os: string; arch: string
    driver: string; operatingSystem: string; ncpu: number; memTotal: number
    containers: number; running: number; paused: number; stopped: number; images: number; projectRoot: string
  }>('/system/info'),
  系统磁盘占用: () => 请求<{
    layersSize: number; imagesSize: number; containersSize: number; volumesSize: number; buildCacheSize: number
    imagesCount: number; containersCount: number; volumesCount: number; buildCacheCount: number
    reclaimable: number; note: string
  }>('/system/disk-usage'),
  系统资源: () => 请求<{
    cpuPct: number; cpuRaw: number; memUsed: number; memLimit: number; memPct: number
    diskUsed: number; diskTotal: number; diskPct: number
    cpus: number; sampled: boolean; note: string
  }>('/system/stats'),
  系统事件: () => 请求<{ id: number; type: string; message: string; time: string; timestamp: number }[]>('/system/events'),
  性能历史: (days: 1 | 7 | 30) => 请求<{
    days: number
    points: { at: string; cpuPct: number; memBytes: number; memLimit: number }[]
    count: number
    note: string
  }>('/system/metrics/history?days=' + days),
  读取设置: () => 请求<设置>('/settings'),
  内网地址: () => 请求<{ addresses: string[]; suggested: string }>('/settings/lan-addresses'),
  通知列表: () => 请求<{ id: number; type: string; category: string; title: string; message: string; read: boolean; createdAt: string }[]>('/notifications'),
  通知摘要: () => 请求<{ total: number; unread: number }>('/notifications/summary'),
  标记通知已读: (id: number) => 请求<{ message: string }>('/notifications/' + id + '/read', { method: 'POST' }),
  全部通知已读: () => 请求<{ message: string }>('/notifications/read-all', { method: 'POST' }),
  删除通知: (id: number) => 请求<{ message: string }>('/notifications/' + id, { method: 'DELETE' }),
  清空通知: () => 请求<{ message: string }>('/notifications', { method: 'DELETE' }),
  通知渠道: () => 请求<{ id: string; name: string; type: string; config: Record<string, string>; enabled: boolean; createdAt: string }[]>('/notification-channels'),
  创建通知渠道: (data: { name: string; type: string; config: Record<string, string>; enabled: boolean }) =>
    请求<{ id: string }>('/notification-channels', { method: 'POST', body: JSON.stringify(data) }),
  更新通知渠道: (id: string, data: { name: string; type: string; config: Record<string, string>; enabled: boolean }) =>
    请求<{ id: string }>('/notification-channels/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify(data) }),
  删除通知渠道: (id: string) => 请求<{ message: string }>('/notification-channels/' + encodeURIComponent(id), { method: 'DELETE' }),
  测试通知渠道: (id: string) => 请求<{ message: string }>('/notification-channels/' + encodeURIComponent(id) + '/test', { method: 'POST' }),
  读取KV: () => 请求<Record<string, string>>('/settings/kv'),
  写KV: (key: string, value: string) => 请求<{ message: string }>('/settings/kv/' + encodeURIComponent(key), { method: 'POST', body: JSON.stringify({ value }) }),
  保存设置: (engine: string) => 请求<设置>('/settings', { method: 'PUT', body: JSON.stringify({ engine }) }),

  容器列表: () => 请求<容器[]>('/containers'),
  重建容器: (id: string, pull = true) =>
    请求<{ message: string; id: string; steps: { step: string; ok: boolean; message: string }[] }>(
      `/containers/${编码(id)}/recreate?pull=${pull}`, { method: 'POST' }),
  容器资源: (id: string) => 请求<{ cpu: number; mem: number; memLimit: number }>(`/containers/${编码(id)}/stats`),
  容器备注: () => 请求<Record<string, string>>('/container-remarks'),
  保存容器备注: (name: string, remark: string) =>
    请求<{ name: string; remark: string }>('/container-remarks/' + encodeURIComponent(name), { method: 'PUT', body: JSON.stringify({ remark }) }),
  批量容器操作: (ids: string[], action: 'start' | 'stop' | 'restart' | 'kill' | 'pause' | 'unpause') =>
    请求<{ message: string; ok: number; failed: string[] }>('/containers/batch', { method: 'POST', body: JSON.stringify({ ids, action }) }),
  创建容器: (data: { name?: string; image: string; ports?: string[]; env?: string[]; command?: string[]; restart?: string; volumes?: string[] }) =>
    请求<{ message: string; id: string }>('/containers', { method: 'POST', body: JSON.stringify(data) }),
  容器详情: (id: string) => 请求<Record<string, unknown>>(`/containers/${编码(id)}`),
  容器操作: (id: string, action: string) => 请求<{ message: string }>(`/containers/${编码(id)}/${action}`, { method: 'POST' }),
  删除容器: (id: string, force = false) => 请求<{ message: string }>(`/containers/${编码(id)}?force=${force}`, { method: 'DELETE' }),
  容器日志: (id: string) => 请求<{ logs: string }>(`/containers/${编码(id)}/logs`),

  镜像列表: () => 请求<镜像[]>('/images'),
  镜像详情: (id: string) => 请求<Record<string, unknown>>(`/images/${编码(id)}`),
  删除镜像: (id: string, force = false) => 请求<{ message: string }>(`/images/${编码(id)}?force=${force}`, { method: 'DELETE' }),
  打标签: (id: string, repo: string, tag: string) => 请求<{ message: string }>(`/images/${编码(id)}/tag`, { method: 'POST', body: JSON.stringify({ repo, tag }) }),

  检查镜像更新: () => 请求<{ checked: number; skipped: number; updates: Record<string, boolean>; failures: { repoTag: string; message: string }[]; elapsed: string }>('/images/check-updates', { method: 'POST' }),
  拉取镜像: async (image: string, 回调: (p: 拉取进度) => void): Promise<void> => {
    const 响应 = await fetch('/api/images/pull', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image }),
    })
    if (!响应.ok || !响应.body) throw new Error(`拉取请求失败(${响应.status})`)
    const 读取器 = 响应.body.getReader()
    const 解码 = new TextDecoder()
    let 缓冲 = ''
    for (;;) {
      const { done, value } = await 读取器.read()
      if (done) break
      缓冲 += 解码.decode(value, { stream: true })
      const 行 = 缓冲.split('\n')
      缓冲 = 行.pop() || ''
      for (const l of 行) {
        if (!l.trim()) continue
        const p = JSON.parse(l) as 拉取进度
        if (p.error) throw new Error(p.error)
        回调(p)
      }
    }
    if (缓冲.trim()) 回调(JSON.parse(缓冲) as 拉取进度)
  },

  卷列表: () => 请求<卷[]>('/volumes'),
  卷使用情况: () => 请求<Record<string, { name: string; id: string; state: string; target: string }[]>>('/volumes/usage'),
  创建卷: (name: string, driver = 'local') => 请求<{ message: string }>('/volumes', { method: 'POST', body: JSON.stringify({ name, driver }) }),
  删除卷: (name: string) => 请求<{ message: string }>(`/volumes/${编码(name)}`, { method: 'DELETE' }),
  网络列表: () => 请求<网络[]>('/networks'),
  创建网络: (data: { name: string; driver?: string; subnet?: string; gateway?: string }) =>
    请求<{ message: string }>('/networks', { method: 'POST', body: JSON.stringify(data) }),
  删除网络: (id: string) => 请求<{ message: string }>(`/networks/${编码(id)}`, { method: 'DELETE' }),
  更新网络: (id: string, data: { subnet?: string; gateway?: string }) =>
    请求<{ message: string }>(`/networks/${编码(id)}`, { method: 'PUT', body: JSON.stringify(data) }),
  清理: (kind: 'containers' | 'images' | 'volumes' | 'networks' | 'build') =>
    请求<{ message: string; deleted: number; spaceReclaimed: number }>('/prune', { method: 'POST', body: JSON.stringify({ kind }) }),

  读取镜像配置: () => 请求<{
    path: string
    registryMirrors: string[] | null
    proxies: Record<string, string> | null
    effectiveMirrors: string[] | null
    writable: boolean
    reason?: string
    hint?: string
    readError?: string
  }>('/docker/daemon-config'),
  保存镜像配置: (data: { registryMirrors: string[]; proxies: Record<string, string> }) =>
    请求<{ message: string; restartRequired: boolean }>('/docker/daemon-config', { method: 'PUT', body: JSON.stringify(data) }),
  镜像源测速: (url: string) => 请求<{
    url: string; status: string; latencyMs: number; httpStatus?: number; error?: string; checkedAt: string
  }>('/images/mirrors/check', { method: 'POST', body: JSON.stringify({ url }) }),
  读GHCR加速: () => 请求<{
    enabled: boolean; mirror: string; resolvePreview: { before: string; after: string }
  }>('/images/ghcr-acceleration'),
  保存GHCR加速: (data: { enabled: boolean; mirror: string }) =>
    请求<{ message: string; enabled: boolean; mirror: string }>('/images/ghcr-acceleration', { method: 'PUT', body: JSON.stringify(data) }),
  镜像仓库列表: () => 请求<{ registries: {
    name: string; url: string; username: string; password: string; passwordSet: boolean; isDefault: boolean; updatedAt: string
  }[] }>('/image-registry'),
  保存镜像仓库: (registries: {
    name: string; url: string; username: string; password: string
  }[]) => 请求<{ message: string }>('/image-registry', { method: 'POST', body: JSON.stringify({ registries }) }),

  自更新信息: () => 请求<{ containerId: string; image: string; revision: string; project: string; workingDir: string; configFile: string; canUpdate: boolean; reason?: string }>('/self-update'),
  自更新: (image?: string) => 请求<{ message: string; image: string; project: string }>('/self-update', { method: 'POST', body: JSON.stringify({ image }) }),
  端口列表: () => 请求<{ tcp: { port: string; proto: string; source: string; state: string; service: string; detail: string }[]; udp: { port: string; proto: string; source: string; state: string; service: string; detail: string }[]; scope: string; note: string; notes?: Record<string, string>; reserved?: { port: number; proto: string; reservedBy: string; note: string }[] }>('/ports'),
  分配端口: (data: { count: number; proto: string; reservedBy?: string; note?: string; dryRun?: boolean }) =>
    请求<{ ports: number[]; message?: string; dryRun?: boolean }>('/ports/allocate', { method: 'POST', body: JSON.stringify(data) }),
  释放端口: (data: { ports?: number[]; reservedBy?: string }) =>
    请求<{ message: string }>('/ports/release', { method: 'POST', body: JSON.stringify(data) }),
  保存端口备注: (key: string, note: string) => 请求<{ message: string; notes: Record<string, string> }>('/ports/notes', { method: 'POST', body: JSON.stringify({ key, note }) }),
  清理候选: () => 请求<{ groups: { group: string; icon: string; risk: string; kind: string; items: { name: string; detail: string; size: number; kind: string; ident: string }[]; size: number; recommendation: 'clean' | 'optional' | 'keep'; reason: string; defaultSelected: boolean }[]; totalSize: number; evaluatedAt: string }>('/cleanup/candidates'),
  应用商店源状态: () => 请求<{
    connected: boolean; status: string; summary: string; source: string; lastSuccess: string
    cachedAt: string; cacheAgeSec: number; appCount: number; candidateCount: number
    customConfigured: boolean; cdnUrl: string
  }>('/appstore/source-status'),
  应用商店源重测: () => 请求<{ ok: boolean; message: string; source: string; appCount: number }>('/appstore/source-retest', { method: 'POST' }),
  应用商店列表: () => 请求<{
    source: string
    note: string
    generated: string
    apps: { id: number; name: string; category: string; description: string; version: string; logo: string; website: string; file: string }[]
  }>('/appstore/apps'),
  应用商店详情: (id: number | string) => 请求<{ compose: string; dotenv?: string; schema?: unknown }>('/appstore/apps/' + id),
  应用商店变量: (id: number | string) => 请求<{
    name: string; compose: string; dotenv: string
    basic: { inputId: string; name: string; label: string; description: string; type: string; default: string; category: string }[]
    advanced: { inputId: string; name: string; label: string; description: string; type: string; default: string; category: string }[]
  }>('/appstore/apps/' + id + '/vars'),
  应用商店渲染: (data: { compose: string; dotenv: string; vars: unknown[]; values: Record<string, string> }) =>
    请求<{ compose: string; dotenv: string }>('/appstore/render', { method: 'POST', body: JSON.stringify(data) }),

  导入项目: (data: { url: string; name?: string; branch?: string; subdir?: string }) =>
    请求<{ message: string; name: string; file: string; docs: string }>('/projects/import', { method: 'POST', body: JSON.stringify(data) }),
  读备注: (name: string) => 请求<{ remark: string }>('/projects/' + 编码(name) + '/remark'),
  存备注: (name: string, remark: string) => 请求<{ message: string }>('/projects/' + 编码(name) + '/remark', { method: 'PUT', body: JSON.stringify({ remark }) }),
  配置历史: (name: string) => 请求<{ id: number; hash: string; createdAt: string; size: number }[]>('/projects/' + 编码(name) + '/history'),
  历史详情: (name: string, id: number) => 请求<{ id: number; project: string; content: string; createdAt: string }>('/projects/' + 编码(name) + '/history/' + id),
  恢复历史: (name: string, id: number) => 请求<{ message: string; content: string }>('/projects/' + 编码(name) + '/history/' + id + '/restore', { method: 'POST' }),
  同步Git: (name: string) => 请求<{ message: string; source: string; file: string }>('/projects/' + 编码(name) + '/sync-git', { method: 'POST' }),
  Git来源: (name: string) => 请求<{ url: string; branch: string; subdir: string; hasSource: boolean }>('/projects/' + 编码(name) + '/git-source'),
  编排预检: (compose: string) => 请求<{
    valid: boolean; services: number; images: string[]; ports: string[]
    issues: { level: string; message: string }[]; summary: string
  }>('/compose/preflight', { method: 'POST', body: JSON.stringify({ compose }) }),
  编排变更对比: (before: string, after: string) => 请求<{
    hasChanges: boolean; added: number; removed: number
    lines: { kind: string; text: string; old: number; new: number }[]
    summary: { total: number; added: number; removed: number }
  }>('/compose/diff', { method: 'POST', body: JSON.stringify({ before, after }) }),
  AI连接列表: () => 请求<{ defaultId: string; items: {
    id: string; name: string; baseUrl: string; apiKey: string; apiKeySet: boolean
    model: string; protocol: string; temperature: number; maxTokens: number; verified: boolean
  }[] }>('/ai/connections'),
  AI保存连接: (data: {
    id?: string; name: string; baseUrl: string; apiKey: string; model: string
    protocol?: string; temperature?: number; maxTokens?: number
  }) => 请求<{ message: string; id: string }>('/ai/connections', { method: 'POST', body: JSON.stringify(data) }),
  AI删除连接: (id: string) => 请求<{ message: string }>('/ai/connections/' + encodeURIComponent(id), { method: 'DELETE' }),
  AI设默认: (id: string) => 请求<{ message: string }>('/ai/connections/' + encodeURIComponent(id) + '/default', { method: 'POST' }),
  AI测试: (data: { id?: string; baseUrl?: string; apiKey?: string; model?: string }) =>
    请求<{ ok: boolean; message: string }>('/ai/test', { method: 'POST', body: JSON.stringify(data) }),
  AI模型列表: (data: { id?: string; baseUrl?: string; apiKey?: string; model?: string }) =>
    请求<{ models: string[]; count: number }>('/ai/models', { method: 'POST', body: JSON.stringify(data) }),
  AI生成编排: (data: { id?: string; prompt: string }) =>
    请求<{ compose: string }>('/ai/compose/generate', { method: 'POST', body: JSON.stringify(data) }),
  项目日志: (name: string, tail = 200) => 请求<{ project: string; logs: string; tail: number }>('/projects/' + 编码(name) + '/logs?tail=' + tail),
  任务历史: (id: number) => 请求<{ id: number; taskId: number; status: string; message: string; manual: boolean; startedAt: string; finishedAt: string }[]>(`/tasks/${id}/history`),
  批量任务: (ids: number[], action: 'enable' | 'disable' | 'run' | 'delete') =>
    请求<{ message: string }>('/tasks/batch', { method: 'POST', body: JSON.stringify({ ids, action }) }),
  镜像更新结果: () => 请求<{ updates: Record<string, boolean>; checkedAt: string; updatable: number }>('/image-updates'),
  清除镜像更新标记: (tag: string) => 请求<{ message: string }>('/image-updates/clear', { method: 'POST', body: JSON.stringify({ tag }) }),
  镜像历史: (id: string) => 请求<{ Id: string; Created: number; CreatedBy: string; Size: number; Comment: string }[]>(`/images/${编码(id)}/history`),
  镜像导出地址: (id: string) => `/api/images/${编码(id)}/export`,
  应用全部镜像更新: () => 请求<{ message: string; results: Record<string, string> }>('/images/updates/apply', { method: 'POST' }),
  批量删除镜像: (ids: string[], force = true) => 请求<{ message: string; ok: number; failed: string[] }>('/images/batch-remove', { method: 'POST', body: JSON.stringify({ ids, force }) }),
  构建缓存: () => 请求<{
    items: { ID: string; Type: string; Description: string; Size: number; InUse: boolean; Shared: boolean; UsageCount: number; CreatedAt: string; LastUsedAt: string }[]
    totalSize: number; count: number; activeCount: number
  }>('/images/build-cache'),
  清理构建缓存: (all = false) => 请求<{ message: string; deleted: number; spaceReclaimed: number }>('/images/build-cache/prune?all=' + all, { method: 'POST' }),
  删除镜像标签: (repoTag: string) => 请求<{ message: string }>('/images/untag', { method: 'POST', body: JSON.stringify({ repoTag }) }),
  导入镜像: async (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    const r = await fetch('/api/images/import', { method: 'POST', body: fd, signal: AbortSignal.timeout(600000) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`)
    return j as { message: string; output: string }
  },
  教程列表: (force = false) => 请求<{ source: string; count: number; error: string; articles: { slug: string; title: string; link: string; summary: string; published: string }[] }>('/tutorials' + (force ? '?refresh=1' : '')),
  教程详情: (slug: string) => 请求<{ slug: string; title: string; link: string; summary: string; content: string; published: string }>('/tutorials/' + 编码(slug)),
  保存教程源: (url: string) => 请求<{ message: string }>('/tutorials/source', { method: 'PUT', body: JSON.stringify({ url }) }),
  Cron预览: (expr: string) => 请求<{ valid: boolean; next: string[]; describe: string; message: string }>('/tasks/cron-preview?expr=' + encodeURIComponent(expr)),
  任务列表: () => 请求<定时任务[]>('/tasks'),
  创建任务: (data: Partial<定时任务>) => 请求<定时任务>('/tasks', { method: 'POST', body: JSON.stringify(data) }),
  更新任务: (id: number, data: Partial<定时任务>) => 请求<定时任务>('/tasks/' + id, { method: 'PUT', body: JSON.stringify(data) }),
  删除任务: (id: number) => 请求<{ message: string }>('/tasks/' + id, { method: 'DELETE' }),
  执行任务: (id: number) => 请求<{ message: string }>('/tasks/' + id + '/run', { method: 'POST' }),
  启用任务: (id: number, enabled: boolean) => 请求<{ message: string; enabled: boolean }>('/tasks/' + id + '/enabled', { method: 'POST', body: JSON.stringify({ enabled }) }),
  导航列表: (includeHidden = false) => 请求<导航项[]>('/navigation' + (includeHidden ? '?includeHidden=1' : '')),
  重建导航: () => 请求<{ message: string; removed: number; orphans: string[]; kept: number }>('/navigation/rebuild', { method: 'POST' }),
  导航分类: () => 请求<string[]>('/navigation/categories'),
  保存导航分类: (categories: string[]) => 请求<{ message: string; categories: string[] }>('/navigation/categories', { method: 'PUT', body: JSON.stringify({ categories }) }),
  保存导航覆盖: (container: string, data: { title?: string; lanUrl?: string; wanUrl?: string; category?: string; hidden?: boolean }) => 请求<{ message: string }>('/navigation/' + encodeURIComponent(container), { method: 'PUT', body: JSON.stringify(data) }),
  重置导航覆盖: (container: string) => 请求<{ message: string }>('/navigation/' + encodeURIComponent(container), { method: 'DELETE' }),

  项目列表: () => 请求<编排项目[]>('/projects'),
  项目详情: (name: string) => 请求<编排项目>(`/projects/${编码(name)}`),
  读compose: (name: string) => 请求<{ compose: string }>(`/projects/${编码(name)}/compose`),
  存compose: (name: string, compose: string) => 请求<{ message: string }>(`/projects/${编码(name)}/compose`, { method: 'PUT', body: JSON.stringify({ compose }) }),
  创建项目: (name: string, compose: string) => 请求<编排项目>('/projects', { method: 'POST', body: JSON.stringify({ name, compose }) }),
  项目操作: (name: string, action: 'start' | 'stop' | 'restart') => 请求<{ message: string; output: string }>(`/projects/${编码(name)}/${action}`, { method: 'POST' }),
  删除项目: (name: string) => 请求<{ message: string }>(`/projects/${编码(name)}`, { method: 'DELETE' }),
}

function 编码(s: string): string { return encodeURIComponent(s) }
