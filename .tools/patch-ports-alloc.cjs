const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/端口.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('分配弹窗')) { console.log('已打过补丁'); process.exit(0) }

// 状态
c = c.replace(
  `  const [范围弹窗, 设范围弹窗] = useState(false)`,
  `  const [范围弹窗, 设范围弹窗] = useState(false)
  const [分配弹窗, 设分配弹窗] = useState(false)
  const [分配数, 设分配数] = useState(1)
  const [分配协议, 设分配协议] = useState('tcp')
  const [分配归属, 设分配归属] = useState('deploy')
  const [分配说明, 设分配说明] = useState('')
  const [预留, 设预留] = useState<{ port: number; proto: string; reservedBy: string; note: string }[]>([])`
)
// 刷新里拉预留
c = c.replace(
  `      .then(r => { 设TCP(r.tcp ?? []); 设UDP(r.udp ?? []); 设说明(r.note ?? ''); 设备注Map(r.notes ?? {}) })`,
  `      .then(r => { 设TCP(r.tcp ?? []); 设UDP(r.udp ?? []); 设说明(r.note ?? ''); 设备注Map(r.notes ?? {}); 设预留(r.reserved ?? []) })`
)
// 函数:分配/释放
c = c.replace(
  `  async function 复制(端口: string) {`,
  `  async function 分配() {
    await 执行('alloc', async () => {
      const r = await api.分配端口({ count: 分配数, proto: 分配协议, reservedBy: 分配归属, note: 分配说明 })
      设消息(r.message || ('已预留端口 ' + r.ports.join(',')))
      设分配弹窗(false)
      await 刷新()
    })
  }

  async function 释放(port: number) {
    if (!window.confirm('释放预留端口 ' + port + '?')) return
    await 执行('release', async () => {
      const r = await api.释放端口({ ports: [port] })
      设消息(r.message)
      await 刷新()
    })
  }

  async function 复制(端口: string) {`
)
// 工具栏:加分配按钮
c = c.replace(
  `        <button className="btn btn-primary" onClick={() => { 设范围草稿(范围); 设范围弹窗(true) }}>
          <图标 名="扳手" 尺寸={14} />范围设置
        </button>`,
  `        <button className="btn" onClick={() => 设分配弹窗(true)}>
          <图标 名="加号" 尺寸={14} />分配端口
        </button>
        <button className="btn btn-primary" onClick={() => { 设范围草稿(范围); 设范围弹窗(true) }}>
          <图标 名="扳手" 尺寸={14} />范围设置
        </button>`
)
// 分配弹窗 + 预留列表:插在 return 开头
const 锚 = `    {范围弹窗 && <div className="modal-mask"`
const 弹窗 = `    {分配弹窗 && <div className="modal-mask" onClick={() => 设分配弹窗(false)}>
      <div className="modal" style={{ width: 'min(440px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="分配端口">
        <div className="modal-head">
          <h3 className="modal-title">分配连续空闲端口</h3>
          <button className="icon-btn" onClick={() => 设分配弹窗(false)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          <div className="setting-hint" style={{ marginBottom: 8 }}>在当前扫描范围 {范围.start}-{范围.end} 内查找连续空闲端口并预留(不占用真实 socket)</div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <label className="form-field"><span className="form-label">数量</span>
              <input className="input" type="number" min={1} max={50} value={分配数} onChange={e => 设分配数(Number(e.target.value))} /></label>
            <label className="form-field"><span className="form-label">协议</span>
              <select className="input" value={分配协议} onChange={e => 设分配协议(e.target.value)}>
                <option value="tcp">TCP</option><option value="udp">UDP</option></select></label>
            <label className="form-field"><span className="form-label">归属</span>
              <input className="input" value={分配归属} onChange={e => 设分配归属(e.target.value)} placeholder="deploy" /></label>
            <label className="form-field"><span className="form-label">备注</span>
              <input className="input" value={分配说明} onChange={e => 设分配说明(e.target.value)} placeholder="可选" /></label>
          </div>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => 设分配弹窗(false)}>取消</button>
          <button className="btn btn-primary" onClick={() => void 分配()}>分配</button>
        </div>
      </div>
    </div>}

    {预留.length > 0 && <section className="card" style={{ marginBottom: 10 }}>
      <div className="logs-head"><图标 名="端口" 尺寸={13} />已预留端口 ({预留.length})</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: 10 }}>
        {预留.map((rp, i) => <span key={i} className="chip chip-blue" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          {rp.port}/{rp.proto} · {rp.reservedBy}{rp.note ? ' · ' + rp.note : ''}
          <button className="icon-btn" title="释放" style={{ width: 16, height: 16 }} onClick={() => void 释放(rp.port)}>
            <图标 名="删除" 尺寸={10} /></button>
        </span>)}
      </div>
    </section>}
` + 锚
c = c.replace(锚, 弹窗)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')