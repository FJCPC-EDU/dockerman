import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api'
import { 导航 } from './data'
import { 图标 } from './icons'

type 结果 = { 类型: string; 标题: string; 副标题?: string; 路径?: string; 动作?: () => void }

// 全局搜索:聚合页面、容器、镜像、编排项目,支持键盘上下选择与回车跳转。
export function 全局搜索({ 打开, 关闭, 跳转 }: { 打开: boolean; 关闭: () => void; 跳转: (p: string) => void }) {
  const [关键字, 设关键字] = useState('')
  const [光标, 设光标] = useState(0)
  const [容器, 设容器] = useState<{ 名: string; id: string; 镜像: string }[]>([])
  const [镜像, 设镜像] = useState<string[]>([])
  const [项目, 设项目] = useState<string[]>([])
  const 输入框 = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!打开) return
    设关键字(''); 设光标(0)
    setTimeout(() => 输入框.current?.focus(), 30)
    api.容器列表().then(list => 设容器(list.map(c => ({
      名: (c.Names?.[0] || '').replace(/^\//, '') || c.Id.slice(0, 12),
      id: c.Id.slice(0, 12),
      镜像: c.Image,
    })))).catch(() => {})
    api.镜像列表().then(list => 设镜像(list.map(i => (i.RepoTags?.[0] || i.Id.slice(0, 12))))).catch(() => {})
    api.项目列表().then(list => 设项目(list.map(p => p.name))).catch(() => {})
  }, [打开])

  const 结果列表 = useMemo<结果[]>(() => {
    const k = 关键字.trim().toLowerCase()
    const 页面 = 导航.filter(n => !k || n.名称.toLowerCase().includes(k) || n.标签.toLowerCase().includes(k))
      .map(n => ({ 类型: '页面', 标题: n.名称, 副标题: n.分组, 路径: n.路径 }))
    const 容器项 = 容器.filter(c => !k || c.名.toLowerCase().includes(k) || c.镜像.toLowerCase().includes(k))
      .slice(0, 8).map(c => ({ 类型: '容器', 标题: c.名, 副标题: c.镜像, 路径: '/containers' }))
    const 镜像项 = 镜像.filter(m => !k || m.toLowerCase().includes(k))
      .slice(0, 6).map(m => ({ 类型: '镜像', 标题: m, 路径: '/images' }))
    const 项目项 = 项目.filter(p => !k || p.toLowerCase().includes(k))
      .slice(0, 6).map(p => ({ 类型: '编排', 标题: p, 路径: '/compose' }))
    return [...页面, ...项目项, ...容器项, ...镜像项].slice(0, 20)
  }, [关键字, 容器, 镜像, 项目])

  useEffect(() => { if (光标 >= 结果列表.length) 设光标(0) }, [结果列表.length, 光标])

  if (!打开) return null

  function 选中(i: number) {
    const r = 结果列表[i]
    if (!r) return
    if (r.路径) 跳转(r.路径)
    关闭()
  }

  return <div className="modal-mask" onClick={关闭}>
    <div className="palette" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="全局搜索">
      <div className="palette-input">
        <图标 名="搜索" 尺寸={16} />
        <input ref={输入框} value={关键字} placeholder="搜索页面、容器、镜像、编排项目..."
          onChange={e => { 设关键字(e.target.value); 设光标(0) }}
          onKeyDown={e => {
            if (e.key === 'ArrowDown') { e.preventDefault(); 设光标((光标 + 1) % Math.max(1, 结果列表.length)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); 设光标((光标 - 1 + 结果列表.length) % Math.max(1, 结果列表.length)) }
            if (e.key === 'Enter') { e.preventDefault(); 选中(光标) }
            if (e.key === 'Escape') 关闭()
          }} />
        <span className="kbd">ESC</span>
      </div>
      <div className="palette-list">
        {结果列表.length === 0
          ? <div className="palette-empty">没有匹配的结果</div>
          : 结果列表.map((r, i) => <button key={`${r.类型}-${r.标题}-${i}`}
            className={`palette-item ${i === 光标 ? 'active' : ''}`}
            onMouseEnter={() => 设光标(i)} onClick={() => 选中(i)}>
            <span className="palette-type">{r.类型}</span>
            <span className="palette-title">{r.标题}</span>
            {r.副标题 && <span className="palette-sub">{r.副标题}</span>}
            <图标 名="右箭头" 尺寸={13} />
          </button>)}
      </div>
      <div className="palette-foot">↑↓ 选择 · Enter 打开 · Esc 关闭</div>
    </div>
  </div>
}

// 通知面板:展示当前容器与镜像的简要状态。
export function 通知面板({ 打开, 关闭, 跳转 }: { 打开: boolean; 关闭: () => void; 跳转: (p: string) => void }) {
  const [项, 设项] = useState<{ 标题: string; 说明: string; 路径: string; 色调: string }[]>([])
  useEffect(() => {
    if (!打开) return
    Promise.all([api.容器列表(), api.镜像列表()]).then(([cs, is]) => {
      const 停 = cs.filter(c => c.State !== 'running')
      const 未用 = is.filter(i => i.Containers === 0)
      设项([
        ...(停.length ? [{ 标题: `${停.length} 个容器未运行`, 说明: 停.map(c => (c.Names?.[0] || '').replace(/^\//, '')).slice(0, 3).join('、'), 路径: '/containers', 色调: 'orange' }] : []),
        ...(未用.length ? [{ 标题: `${未用.length} 个镜像未被使用`, 说明: 未用.map(i => i.RepoTags?.[0] || '').filter(Boolean).slice(0, 3).join('、'), 路径: '/images', 色调: 'blue' }] : []),
        ...(停.length || 未用.length ? [] : [{ 标题: '一切正常', 说明: '没有需要处理的容器或镜像', 路径: '/', 色调: 'green' }]),
      ])
    }).catch(() => 设项([{ 标题: '无法读取引擎状态', 说明: '请检查设置里的引擎地址', 路径: '/settings', 色调: 'red' }]))
  }, [打开])
  if (!打开) return null
  return <div className="modal-mask" onClick={关闭}>
    <div className="notify-panel" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="通知">
      <div className="modal-head">
        <h3 className="modal-title">通知</h3>
        <button className="icon-btn" onClick={关闭} title="关闭">✕</button>
      </div>
      <div className="notify-body">
        {项.length === 0 ? <div className="palette-empty">加载中…</div>
          : 项.map((n, i) => <button key={i} className="notify-item" onClick={() => { 跳转(n.路径); 关闭() }}>
            <span className={`dot ${n.色调 === 'orange' ? 'orange' : ''}`} style={n.色调 === 'blue' ? { background: 'var(--blue-500)' } : n.色调 === 'red' ? { background: 'var(--red-500)' } : undefined} />
            <div><div className="notify-title">{n.标题}</div><div className="notify-sub">{n.说明}</div></div>
            <图标 名="右箭头" 尺寸={13} />
          </button>)}
      </div>
    </div>
  </div>
}