import { useEffect, useState } from 'react'
import { api } from '../api'
import { 图标 } from '../icons'
import { AI设置 } from '../AI设置'
import { 镜像仓库设置 } from '../镜像仓库设置'
import { 部署默认值设置 } from '../部署默认值设置'
import { 认证设置 } from '../认证设置'

const 主题名 = ['forest', 'dark', 'violet', 'amber', 'periwinkle', 'magenta', 'mocha', 'orchid', 'tangerine']
const 渠道类型中文: Record<string, string> = {
  webhook: '自定义 Webhook', wecom: '企业微信', ntfy: 'ntfy',
  gotify: 'Gotify', bark: 'Bark', pushplus: 'PushPlus',
}
const 渠道必填: Record<string, { 键: string; 标签: string }[]> = {
  webhook: [{ 键: 'url', 标签: 'Webhook 地址' }],
  wecom: [{ 键: 'url', 标签: '机器人 Webhook' }],
  ntfy: [{ 键: 'topic', 标签: 'ntfy Topic' }],
  gotify: [{ 键: 'url', 标签: 'Gotify 地址' }, { 键: 'token', 标签: '应用 Token' }],
  bark: [{ 键: 'key', 标签: 'Bark Key' }],
  pushplus: [{ 键: 'token', 标签: 'PushPlus Token' }],
}

const 主题中文: Record<string, string> = {
  forest: '森林绿', dark: '夜间', violet: '紫罗兰', amber: '琥珀', periwinkle: '长春花',
  magenta: '品红', mocha: '摩卡', orchid: '兰花', tangerine: '橘橙',
}

export function 设置页() {
  const [地址, 设地址] = useState('')
  const [原始, 设原始] = useState('')
  const [版本, 设版本] = useState('')
  const [项目根, 设项目根] = useState('')
  const [错误, 设错误] = useState('')
  const [消息, 设消息] = useState('')
  const [主题, 设主题] = useState(() => document.documentElement.getAttribute('data-theme') || 'forest')
  const [更新信息, 设更新信息] = useState<{
    containerId: string; image: string; revision: string; project: string
    workingDir: string; configFile: string; canUpdate: boolean; reason?: string
  } | null>(null)
  const [更新中, 设更新中] = useState(false)
  const [分类, 设分类] = useState('general')
  const [搜索, 设搜索] = useState('')
  const [隐藏侧栏, 设隐藏侧栏] = useState<Record<string, boolean>>({})
  const [诊断, 设诊断] = useState<{ health: string; engine: string; api: string } | null>(null)
  const [渠道, 设渠道] = useState<{ id: string; name: string; type: string; config: Record<string, string>; enabled: boolean }[]>([])
  const [渠道草稿, 设渠道草稿] = useState<{ name: string; type: string; config: Record<string, string> } | null>(null)
  const [通知偏好, 设通知偏好] = useState<Record<string, boolean>>({ task_failed: true, image_update: false, deploy: false })
  const [内网地址, 设内网地址] = useState<string[]>([])
  const [系统信息, 设系统信息] = useState<{
    serverVersion: string; apiVersion: string; engineVersion: string; os: string; arch: string
    driver: string; operatingSystem: string; ncpu: number; memTotal: number
    containers: number; running: number; images: number; projectRoot: string
  } | null>(null)

  async function 复制内网(a: string) {
    try { await navigator.clipboard.writeText(a); 设消息('已复制: ' + a) }
    catch { 设错误('浏览器拒绝了剪贴板访问') }
  }

  // 与其他页面 用操作() 的调用形态保持一致
  async function 执行(_标记: string, 动作: () => Promise<unknown>, 成功?: string): Promise<boolean> {
    设错误(''); 设消息('')
    try {
      await 动作()
      if (成功) 设消息(成功)
      return true
    } catch (e) {
      设错误((e as Error).message)
      return false
    }
  }

  useEffect(() => {
    api.读取设置().then(s => {
      设地址(s.engine); 设原始(s.engine); 设版本(s.apiVersion); 设项目根(s.projectRoot)
    }).catch(e => 设错误(e.message))
    api.自更新信息().then(设更新信息).catch(() => {})
    api.读取KV().then(kv => {
      try { 设隐藏侧栏(JSON.parse(kv['sidebar.hidden'] || '{}')) } catch { /* 忽略损坏的配置 */ }
      if (kv['settings.category']) 设分类(kv['settings.category'])
      if (kv['ui.theme']) { 设主题(kv['ui.theme']); document.documentElement.setAttribute('data-theme', kv['ui.theme']) }
    }).catch(() => {})
    api.健康().then(h => 设诊断({ health: h.ok ? '正常' : '异常', engine: h.engine || '-', api: h.apiVersion || '-' })).catch(() => {})
    api.内网地址().then(r => 设内网地址(r.addresses || [])).catch(() => {})
    api.系统信息().then(设系统信息).catch(() => {})
    api.通知渠道().then(设渠道).catch(() => {})
    api.读取KV().then(kv => {
      try { 设通知偏好(JSON.parse(kv['notify.prefs'] || '{}')) } catch { /* 忽略 */ }
    }).catch(() => {})
  }, [])

  function 切分类(key: string) {
    设分类(key)
    void api.写KV('settings.category', key).catch(() => {})
  }

  async function 切侧栏(key: string) {
    const 新 = { ...隐藏侧栏, [key]: !隐藏侧栏[key] }
    设隐藏侧栏(新)
    await api.写KV('sidebar.hidden', JSON.stringify(新))
    window.dispatchEvent(new Event('dockerman:kv'))
  }

  async function 切通知偏好(键: string) {
    const 新 = { ...通知偏好, [键]: !通知偏好[键] }
    设通知偏好(新)
    // 后端 notifyAll 用逗号分隔的事件名匹配
    const 启用 = Object.entries(新).filter(([, v]) => v).map(([k]) => k).join(',')
    await api.写KV('notify.prefs', 启用)
  }

  async function 保存渠道() {
    if (!渠道草稿 || !渠道草稿.name.trim()) return
    await 执行('ch', async () => {
      await api.创建通知渠道({
        name: 渠道草稿.name.trim(), type: 渠道草稿.type,
        config: 渠道草稿.config, enabled: true,
      })
      设渠道(await api.通知渠道())
      设渠道草稿(null)
    }, '通知渠道已添加')
  }

  async function 删渠道(id: string) {
    if (!window.confirm('删除这个通知渠道吗?')) return
    await 执行('ch', async () => {
      await api.删除通知渠道(id)
      设渠道(await api.通知渠道())
    }, '渠道已删除')
  }

  async function 测渠道(id: string) {
    await 执行('chtest', async () => { await api.测试通知渠道(id) }, '测试通知已发送')
  }

  async function 切渠道(id: string, enabled: boolean) {
    const ch = 渠道.find(x => x.id === id)
    if (!ch) return
    await 执行('ch', async () => {
      await api.更新通知渠道(id, { name: ch.name, type: ch.type, config: ch.config, enabled })
      设渠道(await api.通知渠道())
    })
  }

  async function 保存() {
    设错误(''); 设消息('')
    try {
      const s = await api.保存设置(地址.trim())
      设地址(s.engine); 设原始(s.engine); 设版本(s.apiVersion); 设消息('引擎地址已更新并验证通过')
    } catch (e) { 设错误((e as Error).message) }
  }

  // 分类与搜索筛选:之前 分类/搜索 只改 state 不生效,这里真正过滤设置卡。
  const 分类关键词: Record<string, string[]> = {
    general: ['常规', '引擎连接', '关于与系统信息', '系统诊断', '外观', '主题', '内网地址'],
    deployment: ['部署', '编排项目', '项目根目录', '部署默认值', '私有镜像仓库', '版本更新', '镜像'],
    services: ['服务', '侧边栏显隐', '登录认证', 'AI 助手', '认证'],
    notifications: ['通知', '渠道', '事件偏好', 'webhook', '企业微信', 'ntfy'],
  }
  function 显(分类键: string, 关键词: string): boolean {
    if (分类 !== 分类键) return false
    const q = 搜索.trim().toLowerCase()
    if (!q) return true
    const 词 = (关键词 + ' ' + (分类关键词[分类键] || []).join(' ')).toLowerCase()
    return 词.includes(q)
  }

  function 切主题() {
    const 下一个 = 主题名[(主题名.indexOf(主题) + 1) % 主题名.length]
    设主题(下一个)
    document.documentElement.setAttribute('data-theme', 下一个)
    void api.写KV('ui.theme', 下一个).then(() => window.dispatchEvent(new Event('dockerman:theme'))).catch(() => {})
    void api.读取KV().then(kv => { if (kv['ui.theme']) document.documentElement.setAttribute('data-theme', kv['ui.theme']) }).catch(() => {})
  }

  async function 自更新() {
    if (!window.confirm('将拉取最新镜像并重建本容器。页面会短暂断开,稍后刷新即可。继续吗?')) return
    设更新中(true); 设错误(''); 设消息('')
    try {
      const r = await api.自更新()
      设消息(r.message + '(约 10~30 秒后刷新页面)')
    } catch (e) {
      设错误((e as Error).message)
      设更新中(false)
    }
  }

  return <div className="page">
    <div className="settings-cats">
      {[{ k: 'general', 名: '常规' }, { k: 'deployment', 名: '部署' }, { k: 'services', 名: '服务' }, { k: 'notifications', 名: '通知' }].map(x =>
        <button key={x.k} className={`chip ${分类 === x.k ? 'chip-green' : 'chip-gray'}`}
          style={{ cursor: 'pointer', border: 0 }} onClick={() => 切分类(x.k)}>{x.名}</button>)}
      <input className="input" style={{ width: 180, height: 28, marginLeft: 'auto' }}
        value={搜索} onChange={e => 设搜索(e.target.value)} placeholder="搜索设置项..." />
    </div>
    {错误 && <div className="notice err">⚠ {错误}</div>}
    {消息 && <div className="notice ok">✓ {消息}</div>}
    <div className="settings-grid">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {显('general', '引擎连接 Docker Engine 地址 API 版本 内网地址') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>引擎连接</h2>
          <div style={{ marginBottom: 10 }}>
            <div className="setting-label">Docker Engine 地址</div>
            <div className="setting-hint">保存前会先连接验证，验证失败不会修改当前配置</div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="input" style={{ flex: 1 }} value={地址} onChange={e => 设地址(e.target.value)} placeholder="tcp://127.0.0.1:2375 或 unix:///var/run/docker.sock" />
            <button className="btn btn-primary" onClick={保存}>保存并验证</button>
          </div>
          <div className="setting-row" style={{ marginTop: 12 }}><div><div className="setting-label">当前连接</div><div className="setting-hint mono">{原始 || '未配置'}</div></div></div>
          <div className="setting-row"><div><div className="setting-label">API 版本</div><div className="setting-hint">{版本 || '-'}</div></div></div>
          <div className="setting-row"><div><div className="setting-label">内网地址</div>
            <div className="setting-hint">面板所在主机的 IPv4,用于填导航页的内网访问</div></div>
            {内网地址.length === 0 ? <span className="chip chip-gray">未检测到</span>
              : <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, justifyContent: 'flex-end' }}>
                {内网地址.map(a => <button key={a} className="chip chip-blue" style={{ cursor: 'pointer', border: 0 }}
                  title="点击复制" onClick={() => void 复制内网(a)}>{a}</button>)}
              </div>}
          </div>
        </section>}

        {显('deployment', '编排项目 项目根目录 compose 文件名') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>编排项目</h2>
          <div className="setting-row">
            <div><div className="setting-label">项目根目录</div><div className="setting-hint">每个子文件夹里放一份 compose 即视为一个项目</div></div>
          </div>
          <div className="setting-row"><div><div className="setting-hint mono">{项目根 || '-'}</div></div></div>
          <div className="setting-row">
            <div><div className="setting-label">识别的文件名</div><div className="setting-hint">compose.yaml / compose.yml / docker-compose.yml / docker-compose.yaml</div></div>
          </div>
        </section>}

        {显('general', '关于 系统信息 引擎 API 操作系统 存储驱动 CPU 内存 容器 镜像') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>关于与系统信息</h2>
          <div className="setting-row"><div className="setting-label">名称</div><div className="setting-hint">Dockerman</div></div>
          <div className="setting-row"><div className="setting-label">后端 / 前端</div><div className="setting-hint">Go · TypeScript + React</div></div>
          <div className="setting-row"><div className="setting-label">界面语言</div><div className="setting-hint">简体中文</div></div>
          {系统信息 ? <>
            <div className="setting-row"><div className="setting-label">Docker 引擎</div><div className="setting-hint mono">{系统信息.serverVersion || 系统信息.engineVersion || '-'}</div></div>
            <div className="setting-row"><div className="setting-label">API 版本</div><div className="setting-hint mono">{系统信息.apiVersion || '-'}</div></div>
            <div className="setting-row"><div className="setting-label">操作系统</div><div className="setting-hint">{系统信息.operatingSystem || 系统信息.os || '-'} ({系统信息.arch})</div></div>
            <div className="setting-row"><div className="setting-label">存储驱动</div><div className="setting-hint mono">{系统信息.driver || '-'}</div></div>
            <div className="setting-row"><div className="setting-label">CPU / 内存</div><div className="setting-hint">{系统信息.ncpu} 核 · {(系统信息.memTotal / 1024 ** 3).toFixed(1)} GB</div></div>
            <div className="setting-row"><div className="setting-label">容器 / 镜像</div><div className="setting-hint">{系统信息.containers} 个(运行 {系统信息.running}) · {系统信息.images} 个镜像</div></div>
          </> : <div className="setting-hint">正在读取引擎信息…</div>}
        </section>}
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {显('services', '服务配置 侧边栏显隐 导航页 端口') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>服务配置</h2>
          <div className="setting-row" style={{ marginTop: 10 }}>
            <div><div className="setting-label">侧边栏显隐</div><div className="setting-hint">勾选后从侧边栏隐藏对应入口</div></div>
          </div>
          {[{ k: 'navigation', 名: '导航页' }, { k: 'ports', 名: '端口' }].map(x =>
            <label key={x.k} className="setting-row" style={{ cursor: 'pointer' }}>
              <div className="setting-label">{x.名}</div>
              <input type="checkbox" checked={!隐藏侧栏[x.k]}
                onChange={() => void 切侧栏(x.k)} />
            </label>)}
        </section>}

        {显('general', '系统诊断 引擎连通性 Docker 版本 导出诊断包') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>系统诊断</h2>
          {!诊断 ? <div className="setting-hint">读取中…</div> : <>
            <div className="setting-row"><div className="setting-label">引擎连通性</div>
              <div className="setting-hint">{诊断.health}</div></div>
            <div className="setting-row"><div className="setting-label">Docker 版本</div>
              <div className="setting-hint mono">{诊断.engine}</div></div>
            <div className="setting-row"><div className="setting-label">API 版本</div>
              <div className="setting-hint mono">{诊断.api}</div></div>
            <div className="setting-hint" style={{ marginTop: 8 }}>诊断包只含版本、引擎信息与资源数量,不含密钥、Token、compose 或日志</div>
            <button className="btn btn-primary" style={{ marginTop: 8 }}
              onClick={() => { window.location.href = '/api/system/diagnostics' }}>
              <图标 名="下载" 尺寸={14} />导出诊断包
            </button>
          </>}
        </section>}

        {显('general', '外观 主题配色 切换') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>外观</h2>
          <div className="setting-row">
            <div><div className="setting-label">主题配色</div><div className="setting-hint">当前:{主题中文[主题] || 主题}</div></div>
            <button className="btn" onClick={切主题}><图标 名="月亮" 尺寸={14} />切换</button>
          </div>
        </section>}

        {显('notifications', '通知渠道 事件偏好 定时任务失败 镜像可更新 部署完成 webhook') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>通知渠道管理</h2>
          <div className="setting-hint" style={{ marginBottom: 8 }}>
            定时任务执行失败时会向所有启用的渠道推送消息
          </div>
          <div className="form-label" style={{ marginTop: 6 }}>通知事件偏好</div>
          {[{ k: 'task_failed', 名: '定时任务失败' }, { k: 'image_update', 名: '镜像可更新' }, { k: 'deploy', 名: '部署完成' }].map(x =>
            <label key={x.k} className="setting-row" style={{ cursor: 'pointer' }}>
              <div className="setting-label">{x.名}</div>
              <input type="checkbox" checked={!!通知偏好[x.k]}
                onChange={() => void 切通知偏好(x.k)} />
            </label>)}
          {渠道.length === 0 ? <div className="setting-hint">还没有配置通知渠道</div>
            : 渠道.map(ch => <div className="history-row" key={ch.id}>
              <span style={{ flex: 1, fontSize: '.8rem' }}>{ch.name}</span>
              <span className="chip chip-blue">{渠道类型中文[ch.type] || ch.type}</span>
              <input type="checkbox" checked={ch.enabled} aria-label={'启用' + ch.name}
                onChange={e => void 切渠道(ch.id, e.target.checked)} />
              <button className="icon-btn is-blue" title="发送测试" onClick={() => void 测渠道(ch.id)}>
                <图标 名="铃铛" 尺寸={12} /></button>
              <button className="icon-btn is-red" title="删除" onClick={() => void 删渠道(ch.id)}>
                <图标 名="删除" 尺寸={12} /></button>
            </div>)}
          {渠道草稿 ? <div className="form-field" style={{ marginTop: 10 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <input className="input" placeholder="渠道名称" value={渠道草稿.name}
                onChange={e => 设渠道草稿({ ...渠道草稿, name: e.target.value })} />
              <select className="input" value={渠道草稿.type}
                onChange={e => 设渠道草稿({ ...渠道草稿, type: e.target.value, config: {} })}>
                {Object.entries(渠道类型中文).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              {(渠道必填[渠道草稿.type] || []).map(f => <input key={f.键} className="input"
                placeholder={f.标签} value={渠道草稿.config[f.键] || ''}
                onChange={e => 设渠道草稿({ ...渠道草稿,
                  config: { ...渠道草稿.config, [f.键]: e.target.value } })} />)}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <button className="btn" onClick={() => 设渠道草稿(null)}>取消</button>
              <button className="btn btn-primary" onClick={() => void 保存渠道()}>保存</button>
            </div>
          </div>
            : <button className="btn" style={{ marginTop: 8 }} onClick={() => 设渠道草稿({ name: '', type: 'webhook', config: {} })}>
              <图标 名="加号" 尺寸={14} />添加渠道
            </button>}
        </section>}

        {显('services', '登录认证 用户名 密码 退出登录') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>登录认证</h2>
          <认证设置 on提示={设消息} />
        </section>}

        {显('deployment', '部署默认值 PUID PGID 时区 媒体目录 端口范围') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>部署默认值</h2>
          <部署默认值设置 on提示={设消息} />
        </section>}

        {显('deployment', '私有镜像仓库 地址 用户名 密码') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>私有镜像仓库</h2>
          <镜像仓库设置 on提示={设消息} />
        </section>}

        {显('services', 'AI 助手 模型 连接 API Key 生成 compose') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>AI 助手</h2>
          <AI设置 on提示={设消息} />
        </section>}

        {显('deployment', '版本更新 当前镜像 当前版本 自更新 检查并更新') && <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>版本更新</h2>
          {!更新信息
            ? <div className="setting-hint">读取部署信息…</div>
            : <>
              <div className="setting-row"><div><div className="setting-label">当前镜像</div><div className="setting-hint mono">{更新信息.image || '-'}</div></div></div>
              <div className="setting-row"><div><div className="setting-label">当前版本</div><div className="setting-hint mono">{更新信息.revision ? 更新信息.revision.slice(0, 7) : '未知'}</div></div></div>
              {更新信息.canUpdate
                ? <div className="setting-row">
                  <div><div className="setting-label">自更新</div><div className="setting-hint">拉取 latest 并重建容器</div></div>
                  <button className="btn btn-primary" disabled={更新中} onClick={自更新}>
                    <图标 名="下载" 尺寸={14} />{更新中 ? '更新中…' : '检查并更新'}
                  </button>
                </div>
                : <div className="setting-row">
                  <div><div className="setting-label">无法自更新</div><div className="setting-hint">{更新信息.reason}</div></div>
                </div>}
            </>}
        </section>}
      </div>
    </div>
  </div>
}