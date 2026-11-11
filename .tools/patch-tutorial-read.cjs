const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/教程.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('已读集合')) { console.log('已打过补丁'); process.exit(0) }

// 1. 状态 + 已读持久化
c = c.replace(
  `  const [提交中, 设提交中] = useState(false)
  const { 错误: 操作错误, 消息, 执行 } = 用操作()`,
  `  const [提交中, 设提交中] = useState(false)
  const [已读集合, 设已读集合] = useState<Record<string, boolean>>({})
  const { 错误: 操作错误, 消息, 执行 } = 用操作()

  // 已读状态存 KV(跨设备/重建容器不丢),打开文章时标记。
  useEffect(() => {
    api.读取KV().then(kv => {
      try { 设已读集合(JSON.parse(kv['tutorials.read'] || '{}')) } catch { /* 忽略损坏配置 */ }
    }).catch(() => {})
  }, [])
  async function 标记已读(slug: string) {
    if (已读集合[slug]) return
    const 新 = { ...已读集合, [slug]: true }
    设已读集合(新)
    await api.写KV('tutorials.read', JSON.stringify(新)).catch(() => {})
  }
  async function 全部已读() {
    const 新: Record<string, boolean> = { ...已读集合 }
    for (const a of 列表) 新[a.slug] = true
    设已读集合(新)
    await api.写KV('tutorials.read', JSON.stringify(新)).catch(() => {})
  }
  async function 清除已读() {
    设已读集合({})
    await api.写KV('tutorials.read', '{}').catch(() => {})
  }`
)

// 2. 选中变化时标记已读
c = c.replace(
  `  useEffect(() => {
    if (!当前) { 设正文(''); return }
    设正文('读取中…')`,
  `  useEffect(() => {
    if (!当前) { 设正文(''); return }
    void 标记已读(当前.slug)
    设正文('读取中…')`
)

// 3. 工具栏:加已读统计 + 全部已读/清除按钮
c = c.replace(
  `        <span className="chip chip-gray">{列表.length} 篇</span>
        <button className="btn" onClick={() => 设配置中(true)}>`,
  `        <span className="chip chip-gray">{列表.length} 篇</span>
        <span className="chip chip-green" title="已读 / 总数">{列表.filter(a => 已读集合[a.slug]).length} 已读</span>
        <button className="btn" title="标记全部为已读" onClick={() => void 全部已读()}>
          <图标 名="勾选圆" 尺寸={14} />全部已读</button>
        <button className="btn" title="清除已读标记" onClick={() => void 清除已读()}>
          <图标 名="重放" 尺寸={14} />清除已读</button>
        <button className="btn" onClick={() => 设配置中(true)}>`
)

// 4. 列表项:已读徽标 + 视觉淡化
c = c.replace(
  `            return <button key={a.slug} className={\`tutorial-item \${i === 选中 ? 'active' : ''}\`}
              onClick={() => 设选中(i)}>
              <div className="tutorial-item-title">{a.title}</div>`,
  `            const 已读 = !!已读集合[a.slug]
            return <button key={a.slug} className={\`tutorial-item \${i === 选中 ? 'active' : ''}\`}
              style={已读 && i !== 选中 ? { opacity: .62 } : undefined}
              onClick={() => 设选中(i)}>
              <div className="tutorial-item-title">
                {已读 && <span className="chip chip-green" style={{ marginRight: 6, padding: '0 4px', fontSize: '.6rem' }}>已读</span>}
                {a.title}</div>`
)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')