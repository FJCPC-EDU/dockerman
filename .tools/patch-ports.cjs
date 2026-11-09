const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/端口.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('范围弹窗')) { console.log('已打过补丁'); process.exit(0) }

// 状态
c = c.replace(
  `  const [载入中, 设载入中] = useState(true)`,
  `  const [载入中, 设载入中] = useState(true)
  const [范围, 设范围] = useState({ start: 0, end: 65535 })
  const [范围草稿, 设范围草稿] = useState({ start: 0, end: 65535 })
  const [范围弹窗, 设范围弹窗] = useState(false)`
)
// 载入范围
c = c.replace(
  `  useEffect(() => { 刷新() }, [])`,
  `  useEffect(() => {
    刷新()
    api.读取KV().then(kv => {
      const v = JSON.parse(kv['ports.range'] || '{}')
      const r = { start: Number(v.start) || 0, end: Number(v.end) || 65535 }
      设范围(r); 设范围草稿(r)
    }).catch(() => {})
  }, [])`
)
// 过滤加范围
c = c.replace(
  `  const 过滤 = (列表: 端口行[]) => 列表.filter(r =>
    (状态筛选 === '全部' || r.state === 状态筛选) &&
    (来源筛选 === '全部' || r.source === 来源筛选) &&
    (!搜索 || r.port.includes(搜索) || r.service.includes(搜索)))`,
  `  const 过滤 = (列表: 端口行[]) => 列表.filter(r => {
    const p = Number(r.port)
    if (p < 范围.start || p > 范围.end) return false
    return (状态筛选 === '全部' || r.state === 状态筛选) &&
      (来源筛选 === '全部' || r.source === 来源筛选) &&
      (!搜索 || r.port.includes(搜索) || r.service.includes(搜索))
  })`
)
// useMemo 依赖加范围
c = c.replace(`[tcp, 搜索, 状态筛选, 来源筛选])`, `[tcp, 搜索, 状态筛选, 来源筛选, 范围])`)
c = c.replace(`[udp, 搜索, 状态筛选, 来源筛选])`, `[udp, 搜索, 状态筛选, 来源筛选, 范围])`)

// 函数:保存范围
c = c.replace(
  `  async function 复制(端口: string) {`,
  `  async function 保存范围() {
    let { start, end } = 范围草稿
    start = Math.max(0, Math.min(65535, Number(start) || 0))
    end = Math.max(0, Math.min(65535, Number(end) || 65535))
    if (start > end) { 设消息('起始端口不能大于结束端口'); return }
    const r = { start, end }
    设范围(r); 设范围弹窗(false)
    await api.写KV('ports.range', JSON.stringify(r))
    设消息('端口扫描范围已保存')
  }

  async function 重置范围() {
    const r = { start: 0, end: 65535 }
    设范围(r); 设范围草稿(r); 设范围弹窗(false)
    await api.写KV('ports.range', JSON.stringify(r))
    设消息('已重置为默认范围')
  }

  async function 复制(端口: string) {`
)

// 统计卡:范围改为显示真实范围
c = c.replace(
  `{ 图标名: '扳手', 值: \`\${tcp.length}/\${udp.length}\`, 标签: 'TCP / UDP', 提示: '按协议拆分', 色调: 'orange' },`,
  `{ 图标名: '扳手', 值: \`\${范围.start}-\${范围.end}\`, 标签: '扫描范围', 提示: \`TCP \${tcp.length} / UDP \${udp.length}\`, 色调: 'orange' },`
)

// 范围按钮:替换原来的「范围说明」
c = c.replace(
  `        <button className="btn btn-primary" onClick={() => 设消息(说明 || '容器内无法读取宿主机监听端口')}>
          <图标 名="扳手" 尺寸={14} />范围说明
        </button>`,
  `        <button className="btn btn-primary" onClick={() => { 设范围草稿(范围); 设范围弹窗(true) }}>
          <图标 名="扳手" 尺寸={14} />范围设置
        </button>`
)

// 弹窗:插在 return 的 page div 里最前
const 锚 = `    <提示条 错误={错误} 消息={消息} />`
const 弹窗 = `    {范围弹窗 && <div className="modal-mask" onClick={() => 设范围弹窗(false)}>
      <div className="modal" style={{ width: 'min(400px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="端口扫描范围">
        <div className="modal-head">
          <h3 className="modal-title">端口扫描范围</h3>
          <button className="icon-btn" onClick={() => 设范围弹窗(false)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          <div className="setting-hint">只显示这个范围内的端口记录,设置会持久化保存</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
            <input className="input" type="number" min={0} max={65535} style={{ flex: 1 }}
              value={范围草稿.start} onChange={e => 设范围草稿({ ...范围草稿, start: Number(e.target.value) })} />
            <span>-</span>
            <input className="input" type="number" min={0} max={65535} style={{ flex: 1 }}
              value={范围草稿.end} onChange={e => 设范围草稿({ ...范围草稿, end: Number(e.target.value) })} />
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => void 重置范围()}>重置默认</button>
          <button className="btn btn-primary" onClick={() => void 保存范围()}>保存</button>
        </div>
      </div>
    </div>}
` + 锚
c = c.replace(锚, 弹窗)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')