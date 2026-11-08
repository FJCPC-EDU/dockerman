import { useMemo, useState } from 'react'
import { api } from '../api'
import { 统计行, 搜索框, 分段, 用操作, 提示条 } from '../ui'
import { 图标 } from '../icons'
import { 清理数据 } from '../data'

// 分组名 → 引擎清理类型
const 清理类型: Record<string, 'containers' | 'images' | 'volumes' | 'networks' | 'build'> = {
  构建缓存: 'build',
  悬空镜像: 'images',
  未使用镜像: 'images',
  已停止容器: 'containers',
  未使用网络: 'networks',
  未使用数据卷: 'volumes',
}

function 解析大小(s: string): number {
  const n = parseFloat(s)
  if (!Number.isFinite(n)) return 0
  if (s.includes('GB')) return n * 1024 ** 3
  if (s.includes('MB')) return n * 1024 ** 2
  if (s.includes('KB')) return n * 1024
  return n
}

function 格式化(b: number): string {
  if (b <= 0) return '0 B'
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(2)} MB`
  return `${(b / 1024 ** 3).toFixed(2)} GB`
}

export function 空间清理页() {
  const [风险, 设风险] = useState('全部风险')
  const [搜索, 设搜索] = useState('')
  const [展开, 设展开] = useState<string[]>(清理数据.map(g => g.分组))
  const [选中, 设选中] = useState<string[]>([])
  const [评估时间, 设评估时间] = useState(() => new Date())
  const { 错误, 消息, 忙, 执行, 设消息 } = 用操作()

  const 分组 = useMemo(() => 清理数据.filter(g =>
    (风险 === '全部风险' || g.风险 === 风险) &&
    (!搜索 || g.分组.includes(搜索) || g.项.some(it => it.名.includes(搜索) || it.副.includes(搜索)))),
    [风险, 搜索])

  const 全部候选 = 清理数据.flatMap(g => g.项.map(it => ({ ...it, 分组: g.分组 })))
  const 总数 = 清理数据.reduce((a, g) => a + g.项.length, 0)
  const 可释放 = 全部候选.reduce((a, it) => a + 解析大小(it.大小), 0)
  const 已选大小 = 全部候选.filter(it => 选中.includes(`${it.分组}/${it.名}`)).reduce((a, it) => a + 解析大小(it.大小), 0)

  function 切(名: string) {
    设展开(展开.includes(名) ? 展开.filter(x => x !== 名) : [...展开, 名])
  }
  function 切选(键: string) {
    设选中(选中.includes(键) ? 选中.filter(x => x !== 键) : [...选中, 键])
  }

  // 清理:对选中的分组调用对应类型的 prune;未选择时清理全部已知类型
  async function 执行清理() {
    const 待清理 = 选中.length
      ? [...new Set(选中.map(k => 清理类型[k.split('/')[0]]).filter(Boolean))]
      : [...new Set(清理数据.map(g => 清理类型[g.分组]).filter(Boolean))]
    if (!待清理.length) return
    if (!window.confirm(`将清理以下类型:${待清理.join('、')}。未使用的资源会被永久删除,操作不可撤销。`)) return
    await 执行('prune', async () => {
      let 释放 = 0
      for (const kind of 待清理) {
        const r = await api.清理(kind)
        释放 += r.spaceReclaimed
      }
      设评估时间(new Date())
      设选中([])
      设消息(`清理完成,释放约 ${格式化(释放)}`)
    })
  }

  return <div className="page">
    <提示条 错误={错误} 消息={消息} />
    <统计行 列数={4} 项={[
      { 图标名: '容器', 值: 格式化(可释放), 标签: '预计可释放', 提示: '基于当前 Docker 使用情况', 色调: 'blue' },
      { 图标名: '搜索', 值: 总数, 标签: '清理候选', 提示: '仅列出当前未使用资源', 色调: 'blue' },
      { 图标名: '勾选圆', 值: 选中.length, 标签: '已选择', 提示: 格式化(已选大小), 色调: 'green' },
      { 图标名: '时钟', 值: 评估时间.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }), 标签: '最近评估', 提示: 评估时间.toLocaleDateString('zh-CN'), 色调: 'gray' },
    ]} />
    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索清理候选..." 值={搜索} 变更={设搜索} />
        <分段 项={[{ 标签: '全部风险' }, { 标签: '低风险' }, { 标签: '中风险' }, { 标签: '高风险' }]} 当前={风险} 变更={设风险} />
        <div className="spacer" />
        <button className="btn" onClick={() => { 设评估时间(new Date()); 设选中([]); 设搜索(''); 设风险('全部风险') }}>
          <图标 名="刷新" 尺寸={14} />重新评估
        </button>
        <button className="btn btn-primary" disabled={忙 === 'prune'} onClick={执行清理}>
          <图标 名="空间清理" 尺寸={14} />{忙 === 'prune' ? '清理中…' : '清理'}
        </button>
      </div>
    </div>

    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {分组.map(g => {
        const 组键 = g.项.map(it => `${g.分组}/${it.名}`)
        const 全选 = 组键.every(k => 选中.includes(k))
        return <section className="cleanup-group" key={g.分组}>
          <div className="cleanup-head">
            <button className="icon-btn" onClick={() => 切(g.分组)} title="展开/收起">
              <图标 名={展开.includes(g.分组) ? '下箭头' : '右箭头'} 尺寸={13} />
            </button>
            <input type="checkbox" checked={全选} aria-label={`选择${g.分组}`}
              onChange={() => 设选中(全选 ? 选中.filter(k => !组键.includes(k)) : [...new Set([...选中, ...组键])])} />
            <div className="cell-icon tone-green"><图标 名={g.图标} 尺寸={14} /></div>
            <div className="cleanup-titlebox">
              <span className="cleanup-name">{g.分组}</span>
              <span className="cleanup-count">{g.项.length} 项</span>
            </div>
            <div className="cleanup-right">
              <span className="risk"><span className={`dot ${g.风险 === '低风险' ? '' : 'orange'}`} />{g.风险}</span>
              <span className="cleanup-size">{g.大小}</span>
            </div>
          </div>
          {展开.includes(g.分组) && g.项.map((it, i) => {
            const 键 = `${g.分组}/${it.名}`
            return <div className="cleanup-row" key={i}>
              <input type="checkbox" aria-label={`选择${it.名}`} checked={选中.includes(键)} onChange={() => 切选(键)} />
              <div><div className="nm">{it.名}</div><div className="sub">{it.副}</div></div>
              <div className="amt">{it.大小}</div>
            </div>
          })}
        </section>
      })}
      {分组.length === 0 && <div className="empty" style={{ padding: 40 }}>
        <图标 名="空间清理" 尺寸={28} /><h3>没有匹配的清理候选</h3><p>试试调整搜索关键字或风险等级</p>
      </div>}
      <div style={{ fontSize: '.72rem', color: 'var(--ink-4)', padding: '2px 2px 0' }}>
        共 {总数} 项候选资源{选中.length > 0 && ` · 已选 ${选中.length} 项`}
      </div>
    </div>
  </div>
}