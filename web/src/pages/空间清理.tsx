import { useEffect, useState } from 'react'
import { api } from '../api'
import { 统计行, 搜索框, 分段, 用操作, 提示条 } from '../ui'
import { 图标 } from '../icons'

type 清理项 = { name: string; detail: string; size: number; kind: string; ident: string }
type 清理分组 = {
  group: string; icon: string; risk: string; kind: string; items: 清理项[]; size: number
  recommendation: 'clean' | 'optional' | 'keep'; reason: string; defaultSelected: boolean
}
const 建议中文: Record<string, string> = { clean: '建议清理', optional: '可选清理', keep: '建议保留' }

function 格式化(b: number): string {
  if (!b) return '0 B'
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(2)} MB`
  return `${(b / 1024 ** 3).toFixed(2)} GB`
}

export function 空间清理页() {
  const [分组, 设分组] = useState<清理分组[]>([])
  const [总计, 设总计] = useState(0)
  const [风险, 设风险] = useState('全部风险')
  const [建议, 设建议] = useState('全部建议')
  const [搜索, 设搜索] = useState('')
  const [展开, 设展开] = useState<string[]>([])
  const [选中, 设选中] = useState<string[]>([])
  const [评估时间, 设评估时间] = useState(() => new Date())
  const [载入中, 设载入中] = useState(true)
  const [磁盘明细, 设磁盘明细] = useState<{
    imagesSize: number; containersSize: number; volumesSize: number; buildCacheSize: number
    imagesCount: number; containersCount: number; volumesCount: number; buildCacheCount: number
    reclaimable: number; note: string
  } | null>(null)
  const { 错误, 消息, 忙, 执行, 设消息 } = 用操作()

  const 刷新 = () => {
    设载入中(true)
    api.系统磁盘占用().then(设磁盘明细).catch(() => {})
    api.清理候选()
      .then(r => {
        设分组(r.groups ?? []); 设总计(r.totalSize ?? 0)
        设评估时间(r.evaluatedAt ? new Date(r.evaluatedAt) : new Date())
        设展开((r.groups ?? []).map(g => g.group))
        const 默认键 = (r.groups ?? [])
          .filter(g => g.defaultSelected)
          .flatMap(g => g.items.map(it => (g.kind + '|' + (it.ident || it.name))))
        设选中(默认键)
        设评估时间(new Date())
      })
      .catch(e => 执行('load', () => Promise.reject(e)))
      .finally(() => 设载入中(false))
  }
  useEffect(() => { 刷新() }, [])

  const 键 = (g: 清理分组, it: 清理项) => `${g.kind}|${it.ident || it.name}`
  const 全部项 = 分组.flatMap(g => g.items.map(it => ({ g, it })))
  const 显示 = 分组
    .filter(g => 风险 === '全部风险' || g.risk === 风险)
    .filter(g => 建议 === '全部建议' || 建议中文[g.recommendation] === 建议)
    .map(g => ({ ...g, items: g.items.filter(it => !搜索 || it.name.includes(搜索) || it.detail.includes(搜索)) }))
    .filter(g => g.items.length > 0)

  const 已选大小 = 全部项.filter(x => 选中.includes(键(x.g, x.it))).reduce((a, x) => a + x.it.size, 0)

  function 切(名: string) {
    设展开(展开.includes(名) ? 展开.filter(x => x !== 名) : [...展开, 名])
  }

  async function 执行清理() {
    const 类型 = 选中.length
      ? [...new Set(全部项.filter(x => 选中.includes(键(x.g, x.it))).map(x => x.g.kind))]
      : [...new Set(分组.map(g => g.kind))]
    if (!类型.length) return
    const 有高风险 = 类型.includes('volumes') || 类型.includes('containers')
    const 确认语 = 有高风险
      ? '你选择了数据卷或已停止容器,这类资源可能包含无法恢复的数据。确定继续吗?'
      : `将清理:${类型.join('、')}。未使用的资源会被永久删除,不可撤销。`
    if (!window.confirm(确认语)) return
    await 执行('prune', async () => {
      let 释放 = 0
      const 失败: string[] = []
      for (const kind of 类型) {
        try {
          const r = await api.清理(kind as 'containers' | 'images' | 'volumes' | 'networks' | 'build')
          释放 += r.spaceReclaimed
        } catch (e) {
          失败.push(`${kind}: ${(e as Error).message}`)
        }
      }
      设消息(`清理完成,释放约 ${格式化(释放)}${失败.length ? ';部分失败: ' + 失败.join(';') : ''}`)
      刷新()
    })
  }

  return <div className="page">
    <提示条 错误={错误} 消息={消息} />
    <统计行 列数={4} 项={[
      { 图标名: '容器', 值: 格式化(总计), 标签: '预计可释放', 提示: '基于当前 Docker 使用情况', 色调: 'blue' },
      { 图标名: '搜索', 值: 全部项.length, 标签: '清理候选', 提示: '仅列出当前未使用资源', 色调: 'blue' },
      { 图标名: '勾选圆', 值: 选中.length, 标签: '已选择', 提示: 格式化(已选大小), 色调: 'green' },
      { 图标名: '时钟', 值: 评估时间.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }), 标签: '最近评估', 提示: 评估时间.toLocaleDateString('zh-CN'), 色调: 'gray' },
    ]} />
    {磁盘明细 && <section className="card" style={{ marginBottom: 10 }}>
      <div className="logs-head"><图标 名="磁盘" 尺寸={13} />Docker 存储占用明细
        <span className="chip chip-gray" style={{ marginLeft: 'auto' }}>来自 /system/df</span></div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, padding: 12 }}>
        {[
          { 名: '镜像', 值: 磁盘明细.imagesSize, 数: 磁盘明细.imagesCount, 图标: '镜像' },
          { 名: '容器可写层', 值: 磁盘明细.containersSize, 数: 磁盘明细.containersCount, 图标: '容器' },
          { 名: '数据卷', 值: 磁盘明细.volumesSize, 数: 磁盘明细.volumesCount, 图标: '数据卷' },
          { 名: '构建缓存', 值: 磁盘明细.buildCacheSize, 数: 磁盘明细.buildCacheCount, 图标: '立方体' },
        ].map(x => <div key={x.名} style={{ padding: 10, borderRadius: 8, background: 'var(--bg-soft)' }}>
          <div className="setting-hint" style={{ marginBottom: 4 }}>{x.名} · {x.数} 项</div>
          <div style={{ fontWeight: 700, fontSize: '.95rem' }}>{格式化(x.值)}</div>
        </div>)}
      </div>
      <div className="setting-hint" style={{ padding: '0 12px 12px' }}>
        可安全回收(构建缓存):{格式化(磁盘明细.reclaimable)} · {磁盘明细.note}
      </div>
    </section>}
    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索清理候选..." 值={搜索} 变更={设搜索} />
        <分段 项={[{ 标签: '全部风险' }, { 标签: '低风险' }, { 标签: '中风险' }, { 标签: '高风险' }]} 当前={风险} 变更={设风险} />
        <分段 项={[{ 标签: '全部建议' }, { 标签: '建议清理' }, { 标签: '可选清理' }, { 标签: '建议保留' }]} 当前={建议} 变更={设建议} />
        <div className="spacer" />
        <button className="btn" onClick={刷新} disabled={载入中}>
          <图标 名="刷新" 尺寸={14} />{载入中 ? '评估中…' : '重新评估'}
        </button>
        <button className="btn btn-primary" disabled={忙 === 'prune' || 全部项.length === 0} onClick={执行清理}>
          <图标 名="空间清理" 尺寸={14} />{忙 === 'prune' ? '清理中…' : '清理'}
        </button>
      </div>
    </div>

    {载入中 && <div className="empty" style={{ padding: 50 }}><图标 名="空间清理" 尺寸={26} /><p>正在统计可清理资源…</p></div>}

    {!载入中 && <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {显示.map(g => {
        const 组键 = g.items.map(it => 键(g, it))
        const 全选 = 组键.length > 0 && 组键.every(k => 选中.includes(k))
        return <section className="cleanup-group" key={g.group}>
          <div className="cleanup-head">
            <button className="icon-btn" onClick={() => 切(g.group)} title="展开/收起">
              <图标 名={展开.includes(g.group) ? '下箭头' : '右箭头'} 尺寸={13} />
            </button>
            <input type="checkbox" checked={全选} aria-label={`选择${g.group}`}
              onChange={() => 设选中(全选 ? 选中.filter(k => !组键.includes(k)) : [...new Set([...选中, ...组键])])} />
            <div className="cell-icon tone-green"><图标 名={g.icon} 尺寸={14} /></div>
            <div className="cleanup-titlebox">
              <span className="cleanup-name">{g.group}</span>
              <span className="cleanup-count">{g.items.length} 项</span>
            </div>
            <div className="cleanup-right" title={g.reason}>
              <span className={`chip ${g.recommendation === 'clean' ? 'chip-green' : g.recommendation === 'optional' ? 'chip-orange' : 'chip-gray'}`}>
                {建议中文[g.recommendation] || '可选清理'}
              </span>
              <span className="risk"><span className={`dot ${g.risk === '低风险' ? '' : 'orange'}`} />{g.risk}</span>
              <span className="cleanup-size">{g.size ? 格式化(g.size) : '不适用'}</span>
            </div>
          </div>
          {展开.includes(g.group) && g.items.map((it, i) => {
            const k = 键(g, it)
            return <div className="cleanup-row" key={i}>
              <input type="checkbox" aria-label={`选择${it.name}`} checked={选中.includes(k)} onChange={() => 设选中(选中.includes(k) ? 选中.filter(x => x !== k) : [...选中, k])} />
              <div><div className="nm">{it.name}</div><div className="sub">{it.detail}</div></div>
              <div className="amt">{it.size ? 格式化(it.size) : '不适用'}</div>
            </div>
          })}
        </section>
      })}
      {显示.length === 0 && <div className="empty" style={{ padding: 50 }}>
        <图标 名="空间清理" 尺寸={28} />
        <h3>{搜索 || 风险 !== '全部风险' ? '没有匹配的清理候选' : '当前没有可清理的资源'}</h3>
        <p>{搜索 || 风险 !== '全部风险' ? '试试调整搜索关键字或风险等级' : '未使用的容器、镜像、网络会出现在这里'}</p>
      </div>}
      {显示.length > 0 && <div style={{ fontSize: '.72rem', color: 'var(--ink-4)', padding: '2px 2px 0' }}>
        共 {全部项.length} 项候选资源{选中.length > 0 && ` · 已选 ${选中.length} 项`}
      </div>}
    </div>}
  </div>
}