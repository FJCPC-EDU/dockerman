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

// 通知面板:展示系统通知(落盘)+引擎状态兜底,支持标记已读/删除/清空。
export function 通知面板({ 打开, 关闭, 跳转, 变更 }: {
  打开: boolean; 关闭: () => void; 跳转: (p: string) => void; 变更?: () => void
}) {
  type 通知 = { id: number; type: string; category: string; title: string; message: string; read: boolean; createdAt: string }
  const [列表, 设列表] = useState<通知[]>([])
  const [载入中, 设载入中] = useState(false)

  const 刷新 = () => {
    设载入中(true)
    api.通知列表().then(设列表).catch(() => 设列表([])).finally(() => 设载入中(false))
  }
  useEffect(() => { if (打开) 刷新() }, [打开])

  const 通知路径 = (n: 通知) => n.category === 'image_update' ? '/images'
    : n.category === 'task_failed' ? '/scheduled-tasks'
      : n.category === 'deploy' ? '/compose' : '/'
  const 色调 = (n: 通知) => n.type === 'error' ? 'red' : n.type === 'warning' ? 'orange' : n.type === 'success' ? 'green' : 'blue'

  async function 标记(id: number) {
    await api.标记通知已读(id); 刷新(); 变更?.()
  }
  async function 全部已读() {
    await api.全部通知已读(); 刷新(); 变更?.()
  }
  async function 删除(id: number) {
    await api.删除通知(id); 刷新(); 变更?.()
  }
  async function 清空() {
    if (!window.confirm('清空所有通知吗?')) return
    await api.清空通知(); 刷新(); 变更?.()
  }

  if (!打开) return null
  return <div className="modal-mask" onClick={关闭}>
    <div className="notify-panel" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="通知">
      <div className="modal-head">
        <h3 className="modal-title">通知 {列表.some(n => !n.read) && <span className="chip chip-red" style={{ marginLeft: 6 }}>未读</span>}</h3>
        <button className="icon-btn" onClick={关闭} title="关闭">✕</button>
      </div>
      {列表.length > 0 && <div style={{ display: 'flex', gap: 6, padding: '8px 12px', borderBottom: '1px solid var(--line)' }}>
        <button className="btn" onClick={() => void 全部已读()}>全部已读</button>
        <div className="spacer" />
        <button className="btn" onClick={() => void 清空()}>清空</button>
      </div>}
      <div className="notify-body">
        {载入中 && <div className="palette-empty">加载中…</div>}
        {!载入中 && 列表.length === 0 && <div className="palette-empty">暂无通知</div>}
        {!载入中 && 列表.map(n => <div key={n.id} className="notify-item" style={{ alignItems: 'flex-start' }}>
          <span className={`dot ${色调(n) === 'orange' ? 'orange' : ''}`}
            style={{ marginTop: 6, flex: '0 0 auto', background: 色调(n) === 'red' ? 'var(--red-500)' : 色调(n) === 'blue' ? 'var(--blue-500)' : 色调(n) === 'green' ? 'var(--green-500)' : undefined }} />
          <div style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}
            onClick={() => { if (!n.read) void 标记(n.id); 跳转(通知路径(n)); 关闭() }}>
            <div className="notify-title">{!n.read && <span className="chip chip-red" style={{ marginRight: 5 }}>新</span>}{n.title}</div>
            <div className="notify-sub">{n.message}</div>
            <div style={{ fontSize: '.66rem', color: 'var(--ink-4)', marginTop: 3 }}>
              {new Date(n.createdAt).toLocaleString('zh-CN', { hour12: false })}
            </div>
          </div>
          <button className="icon-btn" title="标记已读" onClick={() => void 标记(n.id)} disabled={n.read}>
            <图标 名="勾选圆" 尺寸={12} /></button>
          <button className="icon-btn is-red" title="删除" onClick={() => void 删除(n.id)}>
            <图标 名="删除" 尺寸={12} /></button>
        </div>)}
      </div>
    </div>
  </div>
}