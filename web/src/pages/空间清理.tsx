import { useState } from 'react'
import { 统计行, 搜索框, 分段 } from '../ui'
import { 图标 } from '../icons'
import { 清理数据 } from '../data'

export function 空间清理页() {
  const [风险, 设风险] = useState('全部风险')
  const [展开, 设展开] = useState<string[]>(清理数据.map(g => g.分组))

  const 分组 = 清理数据.filter(g => 风险 === '全部风险' || g.风险 === 风险)
  const 总数 = 清理数据.reduce((a, g) => a + g.项.length, 0)

  function 切(名: string) {
    设展开(展开.includes(名) ? 展开.filter(x => x !== 名) : [...展开, 名])
  }

  return <div className="page">
    <统计行 列数={4} 项={[
      { 图标名: '容器', 值: '573.66 MB', 标签: '预计可释放', 提示: '基于当前 Docker 使用情况', 色调: 'blue' },
      { 图标名: '搜索', 值: 17, 标签: '清理候选', 提示: '仅列出当前未使用资源', 色调: 'blue' },
      { 图标名: '勾选圆', 值: 0, 标签: '已选择', 提示: '0 B', 色调: 'green' },
      { 图标名: '时钟', 值: '17:56', 标签: '最近评估', 提示: '2026-11-07', 色调: 'gray' },
    ]} />
    <div className="toolbar">
      <div className="toolbar-row">
        <搜索框 占位="搜索清理候选..." />
        <分段 项={[{ 标签: '全部风险' }, { 标签: '低风险' }, { 标签: '中风险' }, { 标签: '高风险' }]} 当前={风险} 变更={设风险} />
        <div className="spacer" />
        <button className="btn"><图标 名="刷新" 尺寸={14} />重新评估</button>
        <button className="btn btn-primary"><图标 名="空间清理" 尺寸={14} />清理</button>
      </div>
    </div>
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {分组.map(g => <section className="cleanup-group" key={g.分组}>
        <div className="cleanup-head">
          <button className="icon-btn" onClick={() => 切(g.分组)} title="展开/收起"><图标 名={展开.includes(g.分组) ? '下箭头' : '右箭头'} 尺寸={13} /></button>
          <button className="icon-btn" title="选择组"><图标 名="加号" 尺寸={13} /></button>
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
        {展开.includes(g.分组) && g.项.map((it, i) => <div className="cleanup-row" key={i}>
          <input type="checkbox" aria-label="选择" />
          <div><div className="nm">{it.名}</div><div className="sub">{it.副}</div></div>
          <div className="amt">{it.大小}</div>
        </div>)}
      </section>)}
      <div style={{ fontSize: '.72rem', color: 'var(--ink-4)', padding: '2px 2px 0' }}>共 {总数} 项候选资源</div>
    </div>
  </div>
}