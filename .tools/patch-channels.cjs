const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/设置.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('通知渠道管理')) { console.log('已打过补丁'); process.exit(0) }

// 状态
c = c.replace(
  `  const [诊断, 设诊断] = useState<{ health: string; engine: string; api: string } | null>(null)`,
  `  const [诊断, 设诊断] = useState<{ health: string; engine: string; api: string } | null>(null)
  const [渠道, 设渠道] = useState<{ id: string; name: string; type: string; config: Record<string, string>; enabled: boolean }[]>([])
  const [渠道草稿, 设渠道草稿] = useState<{ name: string; type: string; config: Record<string, string> } | null>(null)`
)
// 载入
c = c.replace(
  `    api.健康().then(h => 设诊断({ health: h.ok ? '正常' : '异常', engine: h.engine || '-', api: h.apiVersion || '-' })).catch(() => {})`,
  `    api.健康().then(h => 设诊断({ health: h.ok ? '正常' : '异常', engine: h.engine || '-', api: h.apiVersion || '-' })).catch(() => {})
    api.通知渠道().then(设渠道).catch(() => {})`
)
// 类型中文映射(文件顶部)
c = c.replace(
  `const 主题中文: Record<string, string> = {`,
  `const 渠道类型中文: Record<string, string> = {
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

const 主题中文: Record<string, string> = {`
)
// 函数:渠道 CRUD
c = c.replace(
  `  async function 保存() {`,
  `  async function 保存渠道() {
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

  async function 保存() {`
)
// 卡片:插在「版本更新」卡片之前
const 锚 = `        <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>版本更新</h2>`
const 卡片 = `        <section className="card setting-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>通知渠道管理</h2>
          <div className="setting-hint" style={{ marginBottom: 8 }}>
            定时任务执行失败时会向所有启用的渠道推送消息
          </div>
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
        </section>

` + 锚
c = c.replace(锚, 卡片)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')