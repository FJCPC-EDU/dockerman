import { Link } from 'react-router-dom'
import Icon from '../components/Icon'

export default function NotFound() {
  return <section className="simple-page"><span className="empty-mark"><Icon name="image" size={30} /></span><span className="eyebrow">404 · PAGE NOT FOUND</span><h1>这里还没有页面</h1><p className="text-muted">访问的地址未匹配 dockerman 的管理功能。可以从主导航选择功能，或返回仪表盘。</p><Link className="btn btn-primary" to="/"><Icon name="arrowLeft" size={17} />返回仪表盘</Link></section>
}

export function Forbidden() {
  return <section className="simple-page"><span className="empty-mark"><Icon name="lock" size={30} /></span><span className="eyebrow">403 · ACCESS RESTRICTED</span><h1>当前资源访问受限</h1><p className="text-muted">当前账号没有访问该资源的权限。如会话已失效，请重新登录。</p><Link className="btn btn-primary" to="/"><Icon name="arrowLeft" size={17} />返回仪表盘</Link></section>
}

export function Disconnected({ onRetry }: { onRetry?: () => void }) {
  return <section className="simple-page"><span className="empty-mark"><Icon name="alert" size={30} /></span><span className="eyebrow">CONNECTION INTERRUPTED</span><h1>服务连接暂时中断</h1><p className="text-muted">后端或 Docker 服务连接未成功，请检查 dockerman 进程与 Docker 守护进程状态。</p>{onRetry && <button type="button" className="btn btn-primary" onClick={onRetry}><Icon name="refresh" size={17} />重新连接</button>}</section>
}
