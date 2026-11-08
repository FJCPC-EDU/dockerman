import { useMemo, useState } from 'react'
import { 统计行, 搜索框, 分段, 用操作, 提示条 } from '../ui'
import { 图标 } from '../icons'
import { 端口TCP, 端口UDP } from '../data'

type 端口行 = { 端口: string; 来源: string; 状态: string; 服务: string }

function 端口面板({ 协议, 标题, 副标题, 行, 备注, 设备注, on复制 }: {
  协议: 'tcp' | 'udp'
  标题: string
  副标题: string
  行: 端口行[]
  备注: Record<string, string>
  设备注: (k: string, v: string) => void
  on复制: (端口: string) => void
}) {
  return <section className="port-panel">
    <div className="port-head">
      <span className={`port-chip ${协议}`}>{协议.toUpperCase()}</span>
      <div><div className="port-title">{标题}</div><div className="port-sub">{副标题}</div></div>
      <div className="port-count">{行.length} / {行.length}</div>
    </div>
    <table className="ports">
      <thead><tr><th>端口</th><th>来源</th><th>状态</th><th>服务 / 进程</th><th>备注</th><th>操作</th></tr></thead>
      <tbody>
        {行.length === 0 ? <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--ink-4)', padding: 24 }}>没有匹配的端口</td></tr>
          : 行.map((r, i) => {
            const 键 = `${协议}:${r.端口}`
            return <tr key={i}>
              <td className="port-num">{r.端口}</td>
              <td><span className={`chip ${r.来源 === 'Host' ? 'chip-blue' : 'chip-green'}`}>{r.来源}</span></td>
              <td><span className="status-inline"><span className="dot" />{r.状态}</span></td>
              <td>{r.服务}</td>
              <td>
                <input className="note-input" placeholder="添加备注..." value={备注[键] ?? ''}
                  onChange={e => 设备注(键, e.target.value)} />
              </td>
              <td>
                <button className="icon-btn is-blue" title="复制端口" onClick={() => on复制(r.端口)}>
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
  const [搜索, 设搜索] = useState('')
  const [状态筛选, 设状态筛选] = useState('全部')
  const [来源筛选, 设来源筛选] = useState('全部')
  const [备注, 设备注Map] = useState<Record<string, string>>({})
  const { 错误, 消息, 执行, 设消息 } = 用操作()

  const 设备注 = (k: string, v: string) => 设备注Map(prev => ({ ...prev, [k]: v }))

  const 过滤 = (列表: 端口行[]) => 列表.filter(r =>
    (状态筛选 === '全部' || r.状态 === 状态筛选) &&
    (来源筛选 === '全部' || r.来源 === 来源筛选) &&
    (!搜索 || r.端口.includes(搜索) || r.服务.includes(搜索)))

  const tcp = useMemo(() => 过滤(端口TCP), [搜索, 状态筛选, 来源筛选])
  const udp = useMemo(() => 过滤(端口UDP), [搜索, 状态筛选, 来源筛选])

  async function 复制(端口: string) {
    try {
      await navigator.clipboard.writeText(端口)
      设消息(`已复制端口 ${端口}`)
    } catch {
      void 执行('copy', () => Promise.reject(new Error('浏览器拒绝了剪贴板访问')))
    }
  }

  return <div className="page">
    <提示条 错误={错误} 消息={消息} />
    <统计行 列数={4} 项={[
      { 图标名: '端口', 值: 58, 标签: '端口记录', 提示: 'TCP + UDP', 色调: 'blue' },
      { 图标名: '活动', 值: 58, 标签: '已使用', 提示: '当前占用', 色调: 'blue' },
      { 图标名: '勾选圆', 值: 0, 标签: '可用', 提示: '当前空闲', 色调: 'green' },
      { 图标名: '扳手', 值: '0-65535', 标签: '扫描范围', 提示: '当前范围', 色调: 'orange' },
    ]} />
    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索端口号或范围..." 值={搜索} 变更={设搜索} />
        <分段 项={[{ 标签: '全部' }, { 标签: '已使用' }, { 标签: '空闲' }]} 当前={状态筛选} 变更={设状态筛选} />
        <分段 项={[{ 标签: '全部' }, { 标签: 'Host' }, { 标签: 'Container' }]} 当前={来源筛选} 变更={设来源筛选} />
        <div className="spacer" />
        <button className="icon-btn" title="刷新" onClick={() => { 设搜索(''); 设状态筛选('全部'); 设来源筛选('全部') }}>
          <图标 名="刷新" 尺寸={15} />
        </button>
        <button className="btn btn-primary" onClick={() => 设消息('端口扫描范围可在设置中调整,当前 0-65535')}>
          <图标 名="扳手" 尺寸={14} />范围设置
        </button>
      </div>
    </div>
    <div className="ports-grid">
      <端口面板 协议="tcp" 标题="TCP 端口" 副标题="传输控制协议" 行={tcp} 备注={备注} 设备注={设备注} on复制={复制} />
      <端口面板 协议="udp" 标题="UDP 端口" 副标题="用户数据报协议" 行={udp} 备注={备注} 设备注={设备注} on复制={复制} />
    </div>
  </div>
}