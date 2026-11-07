import type { ReactNode } from 'react'

export function 卡片({ 标题, 右侧, children }: { 标题: string; 右侧?: ReactNode; children: ReactNode }) {
  return <section className="card">
    <div className="card-head"><h2>{标题}</h2>{右侧}</div>
    <div className="card-body">{children}</div>
  </section>
}

export function 按钮({ children, onClick, 类型 = '默认', 禁用, 标题 }: {
  children: ReactNode; onClick: () => void; 类型?: '默认' | '主要' | '危险' | '幽灵'; 禁用?: boolean; 标题?: string
}) {
  return <button className={`btn btn-${类型}`} onClick={onClick} disabled={禁用} title={标题}>{children}</button>
}

export function 徽章({ 文本, 色调 = '灰' }: { 文本: string; 色调?: '绿' | '灰' | '红' | '黄' | '蓝' }) {
  return <span className={`badge badge-${色调}`}>{文本}</span>
}

export function 空状态({ 文本 }: { 文本: string }) {
  return <div className="empty">{文本}</div>
}

export function 错误提示({ 文本 }: { 文本: string }) {
  return <div className="alert-error" role="alert">⚠ {文本}</div>
}

export function 成功提示({ 文本 }: { 文本: string }) {
  return <div className="alert-ok" role="status">✓ {文本}</div>
}

export function 加载中() { return <div className="loading">加载中…</div> }

export function 格式化时间(秒: number): string {
  if (!秒) return '—'
  return new Date(秒 * 1000).toLocaleString('zh-CN')
}

export function 格式化大小(字节: number): string {
  if (字节 < 1024) return `${字节} B`
  if (字节 < 1024 ** 2) return `${(字节 / 1024).toFixed(1)} KB`
  if (字节 < 1024 ** 3) return `${(字节 / 1024 ** 2).toFixed(1)} MB`
  return `${(字节 / 1024 ** 3).toFixed(2)} GB`
}

export function 容器名(c: { Names: string[] }): string {
  return c.Names?.[0]?.replace(/^\//, '') || '未命名'
}

export function 镜像标签(i: { RepoTags: string[]; Id: string }): string {
  const t = i.RepoTags?.find(x => x !== '<none>:<none>')
  return t || i.Id.replace('sha256:', '').slice(0, 12)
}
