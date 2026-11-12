import { Link } from 'react-router-dom'

export default function NotFound() {
  return (
    <div className="simple-page">
      <h2>页面不存在</h2>
      <p className="text-muted">访问的地址没有对应的功能页面（404）。</p>
      <Link className="btn btn-primary" to="/">返回仪表盘</Link>
    </div>
  )
}

export function Forbidden() {
  return (
    <div className="simple-page">
      <h2>无权限</h2>
      <p className="text-muted">当前账号没有访问该资源的权限（403）。如为登录失效，请重新登录。</p>
      <Link className="btn btn-primary" to="/">返回仪表盘</Link>
    </div>
  )
}

export function Disconnected({ onRetry }: { onRetry?: () => void }) {
  return (
    <div className="simple-page">
      <h2>连接断开</h2>
      <p className="text-muted">无法连接后端或 Docker 服务，请检查 dockerman 进程与 Docker 守护进程状态。</p>
      {onRetry && <button type="button" className="btn btn-primary" onClick={onRetry}>重新连接</button>}
    </div>
  )
}
