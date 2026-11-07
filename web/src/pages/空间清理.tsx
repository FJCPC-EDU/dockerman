import { useState } from 'react'
import { 清理候选 } from '../data'
import { 图标 } from '../icons'
import { 统计条 } from '../components'

export function 空间清理页() {
  const [风险, 设风险] = useState('全部风险')
  const [搜索, 设搜索] = useState('')
  const 分组 = [...new Set(清理候选.map(c => c.分组))]
  const 列表 = 清理候选.filter(c => (风险 === '全部风险' || c.风险 === 风险) && (c.名称.includes(搜索) || c.详情.includes(搜索)))
  return <div className="cleanup-page">
    <统计条 项={[
      { 值: '573.66 MB', 标签: '预计可释放', 提示: '基于当前 Docker 使用情况' },
      { 值: 17, 标签: '清理候选', 提示: '仅列出当前未使用资源' },
      { 值: 0, 标签: '已选择', 提示: '0 B' },
      { 值: '17:56', 标签: '最近评估', 提示: '2026-11-07' },
    ]} />
    <div className="toolbar-top">
      <div className="filter-tabs inline">
        {['全部风险', '低风险', '中风险', '高风险'].map(r => <button key={r} className={`filter-tab ${风险 === r ? 'active' : ''}`} onClick={() => 设风险(r)}>{r}</button>)}
      </div>
      <div className="toolbar-spacer" />
      <div className="search-box"><图标 名="搜索" 尺寸={16} /><input placeholder="搜索清理候选..." value={搜索} onChange={e => 设搜索(e.target.value)} /></div>
      <button className="btn"><图标 名="刷新" 尺寸={16} />重新评估</button>
      <button className="btn btn-primary">清理</button>
    </div>
    {分组.map(g => {
      const 项 = 列表.filter(c => c.分组 === g)
      if (!项.length) return null
      return <section className="cleanup-group" key={g}>
        <div className="cleanup-group-head"><h3 className="section-title">{g} <span className="count">{项.length} 项</span></h3><span className={`badge badge-${项[0].风险 === '低风险' ? '绿' : '黄'}`}>{项[0].风险}</span><span className="cleanup-group-size">{项.reduce((a, c) => a + parseFloat(c.大小), 0).toFixed(2)} MB</span></div>
        {项.map((c, i) => <div className="cleanup-item" key={i}><label className="checkbox"><input type="checkbox" /></label><span className="cleanup-name">{c.名称}</span><span className="cleanup-detail">{c.详情}</span><span className="cleanup-size">{c.大小}</span></div>)}
      </section>
    })}
  </div>
}
