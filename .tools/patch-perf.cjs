const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/仪表盘.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('性能历史弹窗')) { console.log('已打过补丁'); process.exit(0) }

// 状态
c = c.replace(
  `  const [引导步, 设引导步] = useState(0)`,
  `  const [引导步, 设引导步] = useState(0)
  const [历史打开, 设历史打开] = useState(false)
  const [历史天数, 设历史天数] = useState<1 | 7 | 30>(1)
  const [历史点, 设历史点] = useState<{ at: string; cpuPct: number; memBytes: number; memLimit: number }[]>([])
  const [历史载入, 设历史载入] = useState(false)`
)
// 函数
c = c.replace(
  `  async function 复制(文本: string) {`,
  `  async function 加载历史(days: 1 | 7 | 30) {
    设历史载入(true)
    try { 设历史点((await api.性能历史(days)).points || []) }
    catch { 设历史点([]) }
    finally { 设历史载入(false) }
  }
  useEffect(() => { if (历史打开) void 加载历史(历史天数) }, [历史打开, 历史天数])

  const 历史摘要 = (() => {
    if (!历史点.length) return null
    const 平均 = 历史点.reduce((a, p) => a + p.cpuPct, 0) / 历史点.length
    const 峰值 = Math.max(...历史点.map(p => p.cpuPct))
    const 内存峰 = Math.max(...历史点.map(p => p.memBytes))
    return { 平均, 峰值, 内存峰 }
  })()
  // 生成 SVG 折线(横轴按索引均分,纵轴 0~100*核心数)
  function 折线(取: (p: { cpuPct: number }) => number) {
    if (历史点.length < 2) return ''
    const 最大 = Math.max(100, ...历史点.map(p => p.cpuPct)) * 1.1
    return 历史点.map((p, i) => {
      const x = (i / (历史点.length - 1)) * 720
      const y = 120 - (取(p) / 最大) * 120
      return (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)
    }).join(' ')
  }

  async function 复制(文本: string) {`
)
// 系统资源按钮
c = c.replace(
  `          <button className="icon-btn" title="刷新" style={{ marginLeft: 'auto' }} onClick={刷新}>
            <图标 名="刷新" 尺寸={13} />
          </button>`,
  `          <button className="btn" style={{ marginLeft: 'auto' }} onClick={() => 设历史打开(true)}>
            <图标 名="时钟" 尺寸={13} />性能历史
          </button>
          <button className="icon-btn" title="刷新" onClick={刷新}>
            <图标 名="刷新" 尺寸={13} />
          </button>`
)
// 弹窗:插在 return 后提示条之后
const 锚 = `    <提示条 错误={错误} 消息={提示} />`
const 弹窗 = `    {历史打开 && <div className="modal-mask" onClick={() => 设历史打开(false)}>
      <div className="modal" style={{ width: 'min(880px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="性能历史弹窗">
        <div className="modal-head">
          <h3 className="modal-title">性能历史</h3>
          <button className="icon-btn" onClick={() => 设历史打开(false)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
            <span className="form-label">时间范围</span>
            <select className="input" style={{ width: 160 }} value={历史天数}
              onChange={e => 设历史天数(Number(e.target.value) as 1 | 7 | 30)}>
              <option value={1}>最近 24 小时</option>
              <option value={7}>最近 7 天</option>
              <option value={30}>最近 30 天</option>
            </select>
            <span className="chip chip-gray">{历史点.length} 个采样点</span>
          </div>
          {历史载入 && <div className="palette-empty">正在读取历史…</div>}
          {!历史载入 && 历史点.length === 0 && <div className="palette-empty">
            暂无可用历史。面板每 2 分钟采样一次,运行一段时间后即可查看曲线。
          </div>}
          {!历史载入 && 历史摘要 && <>
            <div className="history-summary" style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10, marginBottom: 12 }}>
              <div className="info-card"><div className="info-card-title">CPU 平均</div><strong>{历史摘要.平均.toFixed(1)}%</strong></div>
              <div className="info-card"><div className="info-card-title">CPU 峰值</div><strong>{历史摘要.峰值.toFixed(1)}%</strong></div>
              <div className="info-card"><div className="info-card-title">内存峰值</div><strong>{格式化大小(历史摘要.内存峰)}</strong></div>
            </div>
            <div className="history-chart" style={{ border: '1px solid var(--line)', borderRadius: 8, padding: 12 }}>
              <div className="form-label" style={{ marginBottom: 6 }}>CPU 负载</div>
              <svg viewBox="0 0 720 120" preserveAspectRatio="none" style={{ width: '100%', height: 140 }}
                role="img" aria-label="CPU 负载曲线">
                <path d="M0 0H720 M0 60H720 M0 120H720" stroke="var(--line)" strokeWidth="1" fill="none" />
                <path d={折线(p => p.cpuPct)} stroke="var(--green-500)" strokeWidth="2" fill="none" />
              </svg>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '.68rem', color: 'var(--ink-4)' }}>
                <span>{历史点.length ? new Date(历史点[0].at).toLocaleString('zh-CN', { hour12: false }) : '-'}</span>
                <span>{历史点.length ? new Date(历史点[历史点.length - 1].at).toLocaleString('zh-CN', { hour12: false }) : '-'}</span>
              </div>
            </div>
            <p style={{ fontSize: '.7rem', color: 'var(--ink-4)', marginTop: 8 }}>
              面板进程可见的容器资源采样;缺失区间按无数据处理,不按空闲计算。
            </p>
          </>}
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => void 加载历史(历史天数)}>刷新</button>
          <button className="btn btn-primary" onClick={() => 设历史打开(false)}>关闭</button>
        </div>
      </div>
    </div>}
` + 锚
c = c.replace(锚, 弹窗)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')