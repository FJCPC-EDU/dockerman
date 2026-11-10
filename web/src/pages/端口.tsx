import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { 统计行, 搜索框, 分段, 用操作, 提示条 } from '../ui'
import { 图标 } from '../icons'

type 端口行 = { port: string; proto: string; source: string; state: string; service: string; detail: string }

function 端口面板({ 协议, 标题, 副标题, 行, 备注, 设备注, on复制, on刷新 }: {
  协议: 'tcp' | 'udp'
  标题: string
  副标题: string
  行: 端口行[]
  备注: Record<string, string>
  设备注: (k: string, v: string) => void
  on复制: (端口: string) => void
  on刷新: () => void
}) {
  return <section className="port-panel">
    <div className="port-head">
      <span className={`port-chip ${协议}`}>{协议.toUpperCase()}</span>
      <div><div className="port-title">{标题}</div><div className="port-sub">{副标题}</div></div>
      <div className="port-count">{行.length} 条</div>
      <button className="icon-btn" title="刷新" onClick={on刷新}><图标 名="刷新" 尺寸={13} /></button>
    </div>
    <table className="ports">
      <thead><tr><th>端口</th><th>来源</th><th>状态</th><th>服务 / 进程</th><th>备注</th><th>操作</th></tr></thead>
      <tbody>
        {行.length === 0
          ? <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--ink-4)', padding: 24 }}>没有匹配的端口</td></tr>
          : 行.map((r, i) => {
            const 键 = `${协议}:${r.port}`
            return <tr key={`${r.port}-${r.service}-${i}`}>
              <td className="port-num">{r.port}</td>
              <td><span className={`chip ${r.source === 'Host' ? 'chip-blue' : 'chip-green'}`}>{r.source}</span></td>
              <td><span className="status-inline"><span className={`dot ${r.state === '使用中' ? '' : 'gray'}`} />{r.state}</span></td>
              <td title={r.detail}>{r.service}</td>
              <td>
                <input className="note-input" placeholder="添加备注..." value={备注[键] ?? ''}
                  onChange={e => 设备注(键, e.target.value)} />
              </td>
              <td>
                <button className="icon-btn is-blue" title="复制端口" onClick={() => on复制(r.port)}>
                  <图标 名="复制" 尺寸={13} />
                </button>
              </td>
            </tr>
          })}
      </tbody>
    </table>
  </section>
}

export function 端口页() {
  const [tcp, 设TCP] = useState<端口行[]>([])
  const [udp, 设UDP] = useState<端口行[]>([])
  const [说明, 设说明] = useState('')
  const [搜索, 设搜索] = useState('')
  const [状态筛选, 设状态筛选] = useState('全部')
  const [来源筛选, 设来源筛选] = useState('全部')
  const [备注, 设备注Map] = useState<Record<string, string>>({})
  const [载入中, 设载入中] = useState(true)
  const [范围, 设范围] = useState({ start: 0, end: 65535 })
  const [范围草稿, 设范围草稿] = useState({ start: 0, end: 65535 })
  const [范围弹窗, 设范围弹窗] = useState(false)
  const [分配弹窗, 设分配弹窗] = useState(false)
  const [分配数, 设分配数] = useState(1)
  const [分配协议, 设分配协议] = useState('tcp')
  const [分配归属, 设分配归属] = useState('deploy')
  const [分配说明, 设分配说明] = useState('')
  const [预留, 设预留] = useState<{ port: number; proto: string; reservedBy: string; note: string }[]>([])
  const { 错误, 消息, 执行, 设消息 } = 用操作()

  const 刷新 = () => {
    设载入中(true)
    api.端口列表()
      .then(r => { 设TCP(r.tcp ?? []); 设UDP(r.udp ?? []); 设说明(r.note ?? ''); 设备注Map(r.notes ?? {}); 设预留(r.reserved ?? []) })
      .catch(e => 执行('load', () => Promise.reject(e)))
      .finally(() => 设载入中(false))
  }
  useEffect(() => {
    刷新()
    api.读取KV().then(kv => {
      const v = JSON.parse(kv['ports.range'] || '{}')
      const r = { start: Number(v.start) || 0, end: Number(v.end) || 65535 }
      设范围(r); 设范围草稿(r)
    }).catch(() => {})
  }, [])

  // 备注改动防抖落盘,避免每敲一个字就写文件
  const 落盘定时器 = useRef<ReturnType<typeof setTimeout> | null>(null)
  const 设备注 = (k: string, v: string) => {
    设备注Map(prev => ({ ...prev, [k]: v }))
    if (落盘定时器.current) clearTimeout(落盘定时器.current)
    落盘定时器.current = setTimeout(() => {
      api.保存端口备注(k, v).catch(() => {})
    }, 600)
  }

  const 过滤 = (列表: 端口行[]) => 列表.filter(r => {
    const p = Number(r.port)
    if (p < 范围.start || p > 范围.end) return false
    return (状态筛选 === '全部' || r.state === 状态筛选) &&
      (来源筛选 === '全部' || r.source === 来源筛选) &&
      (!搜索 || r.port.includes(搜索) || r.service.includes(搜索))
  })

  const 过滤TCP = useMemo(() => 过滤(tcp), [tcp, 搜索, 状态筛选, 来源筛选, 范围])
  const 过滤UDP = useMemo(() => 过滤(udp), [udp, 搜索, 状态筛选, 来源筛选, 范围])

  const 全部 = [...tcp, ...udp]
  const 使用中 = 全部.filter(x => x.state === '使用中').length
  const 服务数 = new Set(全部.map(x => x.service).filter(Boolean)).size

  async function 保存范围() {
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

  async function 分配() {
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

  async function 复制(端口: string) {
    try {
      await navigator.clipboard.writeText(端口)
      设消息(`已复制端口 ${端口}`)
    } catch {
      void 执行('copy', () => Promise.reject(new Error('浏览器拒绝了剪贴板访问')))
    }
  }

  return <div className="page">
    {分配弹窗 && <div className="modal-mask" onClick={() => 设分配弹窗(false)}>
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
    {范围弹窗 && <div className="modal-mask" onClick={() => 设范围弹窗(false)}>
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
    <提示条 错误={错误} 消息={消息} />
    <统计行 列数={4} 项={[
      { 图标名: '端口', 值: 全部.length, 标签: '端口记录', 提示: 说明 || '容器发布端口', 色调: 'blue' },
      { 图标名: '活动', 值: 使用中, 标签: '已使用', 提示: '当前占用', 色调: 'blue' },
      { 图标名: '容器', 值: 服务数, 标签: '关联服务', 提示: '发布端口的容器', 色调: 'green' },
      { 图标名: '扳手', 值: `${范围.start}-${范围.end}`, 标签: '扫描范围', 提示: `TCP ${tcp.length} / UDP ${udp.length}`, 色调: 'orange' },
    ]} />
    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索端口号或服务名..." 值={搜索} 变更={设搜索} />
        <分段 项={[{ 标签: '全部' }, { 标签: '使用中' }, { 标签: '已停止' }]} 当前={状态筛选} 变更={设状态筛选} />
        <分段 项={[{ 标签: '全部' }, { 标签: 'Host' }, { 标签: 'Container' }]} 当前={来源筛选} 变更={设来源筛选} />
        <div className="spacer" />
        <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 设状态筛选('全部'); 设来源筛选('全部'); 刷新() }}>
          <图标 名="刷新" 尺寸={15} />
        </button>
        <button className="btn" onClick={() => 设分配弹窗(true)}>
          <图标 名="加号" 尺寸={14} />分配端口
        </button>
        <button className="btn btn-primary" onClick={() => { 设范围草稿(范围); 设范围弹窗(true) }}>
          <图标 名="扳手" 尺寸={14} />范围设置
        </button>
      </div>
    </div>

    {载入中 && <div className="empty" style={{ padding: 50 }}><图标 名="端口" 尺寸={26} /><p>正在读取端口映射…</p></div>}

    {!载入中 && <div className="ports-grid">
      <端口面板 协议="tcp" 标题="TCP 端口" 副标题="传输控制协议" 行={过滤TCP}
        备注={备注} 设备注={设备注} on复制={复制} on刷新={刷新} />
      <端口面板 协议="udp" 标题="UDP 端口" 副标题="用户数据报协议" 行={过滤UDP}
        备注={备注} 设备注={设备注} on复制={复制} on刷新={刷新} />
    </div>}
  </div>
}