import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { api, configureApi, setCsrf, type AuthStatus, type OkResp } from './api'
import { notify, subscribeNotice, type Tone } from './lib'
import { Field, Modal } from './components/Modal'
import Dialog from './components/Dialog'
import Icon, { type IconName } from './components/Icon'
import AccountPanel from './components/AccountPanel'
import ThemePicker from './components/ThemePicker'
import { clearDashboardCache } from './dashboard-cache'
import { defaultUpdateImage, MIN_PASSWORD_LENGTH, isSelfUpdateCheck, isSystemInfo, type SystemInfo } from './components/account'
import Login from './pages/Login'
import NotFound, { Forbidden } from './pages/NotFound'
import Dashboard from './pages/Dashboard'
import NavigationPage from './pages/Navigation'
import Tasks from './pages/Tasks'
import Compose from './pages/Compose'
import Containers from './pages/Containers'
import ContainerFiles from './pages/ContainerFiles'
import ContainerTerminal from './pages/ContainerTerminal'
import Images from './pages/Images'
import Volumes from './pages/Volumes'
import Ports from './pages/Ports'
import Cleanup from './pages/Cleanup'
import Notify from './pages/Notify'
import MCPSettings from './pages/MCPSettings'
import HostFiles from './pages/HostFiles'

interface NavItem { to: string; label: string; icon: IconName; end?: boolean }
interface NavGroup { title: string; items: NavItem[] }

const NAV: NavGroup[] = [
  { title: '概览', items: [
    { to: '/', label: '仪表盘', icon: 'dashboard', end: true },
    { to: '/navigation', label: '导航页', icon: 'compass' },
    { to: '/tasks', label: '定时任务', icon: 'clock' },
  ] },
  { title: '运行资源', items: [
    { to: '/compose', label: 'Compose 项目', icon: 'compose' },
    { to: '/containers', label: '容器', icon: 'container' },
    { to: '/container-files', label: '文件管理', icon: 'folder' },
    { to: '/container-terminal', label: '终端', icon: 'terminal' },
    { to: '/images', label: '镜像', icon: 'image' },
    { to: '/volumes', label: '数据卷', icon: 'volume' },
    { to: '/ports', label: '端口', icon: 'ports' },
  ] },
  { title: '运维与设置', items: [
    { to: '/cleanup', label: '空间清理', icon: 'cleanup' },
    { to: '/notify', label: '通知设置', icon: 'notify' },
    { to: '/mcp', label: 'MCP 设置', icon: 'key' },
    { to: '/host-files', label: '宿主机文件', icon: 'folder' },
  ] },
]

const NAV_ITEMS: NavItem[] = NAV.flatMap((group) => group.items)

interface Toast { id: number; message: string; tone: Tone }
type SessionStatus = AuthStatus & { username?: string }

function Navigation({ onNavigate }: { onNavigate?: () => void }) {
  return <nav className="nav-list" aria-label="管理功能">{NAV.map((group) => <section className="nav-group" key={group.title} aria-label={group.title}><h2 className="nav-group-title">{group.title}</h2>{group.items.map((n) => <NavLink key={n.to} to={n.to} end={n.end} onClick={onNavigate} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}><Icon name={n.icon} /><span>{n.label}</span></NavLink>)}</section>)}</nav>
}

export default function App() {
  const [status, setStatus] = useState<SessionStatus | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authError, setAuthError] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [navOpen, setNavOpen] = useState(false)
  const [accountOpen, setAccountOpen] = useState(false)
  const [logoutBusy, setLogoutBusy] = useState(false)
  const [pwdOpen, setPwdOpen] = useState(false)
  const [pwdOld, setPwdOld] = useState('')
  const [pwdNew, setPwdNew] = useState('')
  const [pwdBusy, setPwdBusy] = useState(false)
  const [system, setSystem] = useState<SystemInfo | null>(null)
  const [systemBusy, setSystemBusy] = useState(false)
  const [systemError, setSystemError] = useState('')
  const [updating, setUpdating] = useState(false)
  const [updateNotice, setUpdateNotice] = useState(false)
  const [updateNoticeClosed, setUpdateNoticeClosed] = useState(false)
  const [autoCheck, setAutoCheck] = useState(false)
  const updatingRef = useRef(false)
  const authRequest = useRef(0)
  const location = useLocation()
  const username = typeof status?.username === 'string' ? status.username.trim() : ''
  const accountName = username || '账号名称未返回'
  const pageTitle = NAV_ITEMS.find((n) => n.to === location.pathname)?.label ?? '工作区'
  const pageGroup = NAV.find((group) => group.items.some((item) => item.to === location.pathname))?.title ?? 'Docker 工作区'

  const refresh = useCallback(async () => {
    const request = ++authRequest.current
    setAuthLoading(true)
    try {
      const s = await api.post<SessionStatus>('/api/auth/status')
      if (request !== authRequest.current) return
      setCsrf(s.csrf || '')
      if (!s.authenticated) clearDashboardCache()
      setStatus(s); setAuthError(false)
    } catch {
      if (request !== authRequest.current) return
      clearDashboardCache()
      setAuthError(true); setStatus(null)
    } finally { if (request === authRequest.current) setAuthLoading(false) }
  }, [])

  const refreshSystem = useCallback(async () => {
    setSystemBusy(true)
    try {
      const info = await api.get<unknown>('/api/system')
      if (!isSystemInfo(info)) throw new Error('运行信息响应格式异常，请重新读取')
      setSystem(info); setSystemError('')
    } catch (e) { setSystemError(e instanceof Error ? e.message : '运行信息尚未读取成功') }
    finally { setSystemBusy(false) }
  }, [])

  const onUpdateBusy = useCallback((busy: boolean) => { updatingRef.current = busy; setUpdating(busy) }, [])
  const onSystem = useCallback((info: SystemInfo) => { setSystem(info); setSystemError('') }, [])

  useEffect(() => {
    configureApi({
      onUnauthorized: () => {
        if (updatingRef.current) return
        clearDashboardCache()
        setCsrf('')
        setStatus((s) => s ? { ...s, authenticated: false, csrf: '' } : null)
      },
      onNotice: (m, t) => notify(m, t),
    })
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (status?.authenticated) void refreshSystem()
    else { setSystem(null); setAccountOpen(false); setPwdOpen(false); setNavOpen(false) }
  }, [status?.authenticated, refreshSystem])

  useEffect(() => {
    if (!status?.authenticated) { setUpdateNotice(false); return }
    if (!system?.self_update?.available || updating) { setUpdateNotice(false); return }
    let alive = true
    let timer = 0
    const check = async () => {
      try {
        const raw = await api.post<unknown>('/api/system/update/check', { image: defaultUpdateImage(system) })
        if (alive) setUpdateNotice(isSelfUpdateCheck(raw) && raw.update_available === true)
      } catch { if (alive) setUpdateNotice(false) }
      if (alive) timer = window.setTimeout(() => void check(), 15 * 60 * 1000)
    }
    timer = window.setTimeout(() => void check(), 2000)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [status?.authenticated, system?.self_update?.available, system?.self_update?.current_image_id, system?.default_update_image, updating])

  useEffect(() => {
    let id = 0
    const timers = new Set<number>()
    const unsubscribe = subscribeNotice((message, tone) => {
      const t = { id: ++id, message, tone }
      setToasts((prev) => [...prev.slice(-3), t])
      const timer = window.setTimeout(() => { setToasts((prev) => prev.filter((x) => x.id !== t.id)); timers.delete(timer) }, 6000)
      timers.add(timer)
    })
    return () => { unsubscribe(); timers.forEach((timer) => window.clearTimeout(timer)) }
  }, [])

  useEffect(() => { setNavOpen(false) }, [location.pathname])
  useEffect(() => {
    const media = window.matchMedia('(min-width: 981px)')
    const closeOnDesktop = () => { if (media.matches) setNavOpen(false) }
    media.addEventListener('change', closeOnDesktop)
    return () => media.removeEventListener('change', closeOnDesktop)
  }, [])

  async function logout() {
    if (logoutBusy || updatingRef.current) return
    setLogoutBusy(true)
    try {
      await api.post<OkResp>('/api/auth/logout')
      clearDashboardCache(username)
      setCsrf(''); await refresh()
      notify('已退出登录', 'info')
    } catch (e) { notify(e instanceof Error ? e.message : '退出登录未成功', 'error') }
    finally { setLogoutBusy(false) }
  }

  function closePassword() { if (!pwdBusy) { setPwdOpen(false); setPwdOld(''); setPwdNew('') } }
  async function changePassword() {
    if (pwdBusy) return
    if (!pwdOld || pwdNew.length < MIN_PASSWORD_LENGTH) { notify(`请填写当前密码，新密码至少 ${MIN_PASSWORD_LENGTH} 字符`, 'warning'); return }
    setPwdBusy(true)
    try {
      await api.post<OkResp>('/api/auth/password', { old: pwdOld, new: pwdNew })
      notify('密码已修改', 'success')
      setPwdOpen(false); setPwdOld(''); setPwdNew('')
    } catch (e) { notify(e instanceof Error ? e.message : '密码修改未成功，请检查当前密码', 'error') }
    finally { setPwdBusy(false) }
  }

  const toastStack = <ToastStack toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
  if (authLoading && !status) return <div className="app-boot"><div className="public-appearance"><ThemePicker /></div><img src="/dockerman-icon.png" className="boot-icon" alt="" /><div className="boot-mark">DockerMan</div><Icon name="loader" className="is-spinning" /><p className="text-muted" role="status">正在连接后端服务…</p>{toastStack}</div>
  if (authError) return <div className="app-boot"><div className="public-appearance"><ThemePicker /></div><img src="/dockerman-icon.png" className="boot-icon" alt="" /><div className="boot-mark">DockerMan</div><h1>连接暂时中断</h1><p className="text-muted">后端服务连接未成功，请检查 DockerMan 进程与 /api 接口。</p><button type="button" className="btn btn-primary" disabled={authLoading} aria-busy={authLoading} onClick={() => void refresh()}><Icon name="refresh" size={16} />{authLoading ? '连接中…' : '重试连接'}</button>{toastStack}</div>
  if (!status?.authenticated) return <><div className="public-appearance"><ThemePicker /></div><Login status={status} onSuccess={refresh} />{toastStack}</>

  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">跳转到工作区</a>
      <aside className="sidebar" aria-label="桌面主导航">
        <NavLink to="/" className="brand"><img src="/dockerman-icon.png" alt="" className="brand-mark" /><span><strong className="brand-name">DockerMan</strong></span></NavLink>
        {updateNotice && !updateNoticeClosed && <aside className="self-update-card" aria-label="DockerMan 更新提醒">
          <div className="self-update-card-head"><Icon name="download" size={17} /><strong>DockerMan 有更新</strong><button type="button" className="icon-btn" aria-label="关闭更新提醒" onClick={() => setUpdateNoticeClosed(true)}><Icon name="close" size={14} /></button></div>
          <p>远端镜像已发布新版本，当前运行版本可以更新。</p>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { setAutoCheck(true); setAccountOpen(true) }}>查看并更新</button>
        </aside>}
        <Navigation />
        <div className="sidebar-foot"><span>单机 Docker 管理器</span><button type="button" className="sidebar-version" onClick={() => setAccountOpen(true)} aria-label="查看 DockerMan 版本与关于"><Icon name="info" size={14} /><span>{system?.version || '版本待获取'}</span><Icon name="chevronRight" size={13} /></button></div>
      </aside>
      <div className="main-area">
        <header className="topbar">
          <button type="button" className="icon-btn nav-toggle" onClick={() => setNavOpen(true)} aria-label="打开导航菜单" aria-expanded={navOpen} aria-controls="mobile-navigation"><Icon name="menu" /></button>
          <div className="topbar-title"><span className="topbar-crumb">{pageGroup}</span><span className="topbar-sep" aria-hidden="true">/</span><strong>{pageTitle}</strong></div>
          <div className="topbar-actions">
            {updating && <button type="button" className="btn btn-secondary btn-sm update-indicator" onClick={() => setAccountOpen(true)}><Icon name="loader" size={15} className="is-spinning" /><span>更新检查中</span></button>}
            <ThemePicker />
            <button type="button" className="account-chip" onClick={() => setAccountOpen(true)} aria-label={`打开账户与关于：${accountName}`}><span className="avatar-small"><Icon name="user" size={17} /></span><span className="account-name">{accountName}</span><Icon name="chevronRight" size={15} /></button>
          </div>
        </header>
        <main className="page" id="main" tabIndex={-1}>
          <Routes>
            <Route path="/" element={<Dashboard cacheKey={username} />} />
            <Route path="/navigation" element={<NavigationPage />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/compose" element={<Compose />} />
            <Route path="/containers" element={<Containers />} />
            <Route path="/container-files" element={<ContainerFiles />} />
            <Route path="/container-terminal" element={<ContainerTerminal />} />
            <Route path="/images" element={<Images />} />
            <Route path="/volumes" element={<Volumes />} />
            <Route path="/ports" element={<Ports />} />
            <Route path="/cleanup" element={<Cleanup />} />
            <Route path="/notify" element={<Notify />} />
            <Route path="/mcp" element={<MCPSettings />} />
            <Route path="/host-files" element={<HostFiles />} />
            <Route path="/forbidden" element={<Forbidden />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
      </div>
      <Dialog open={navOpen} title="主导航" onClose={() => setNavOpen(false)} variant="nav" id="mobile-navigation" footer={<span className="text-muted small">DockerMan · {system?.version || '版本待获取'}</span>}><div className="mobile-brand"><img src="/dockerman-icon.png" alt="" /><strong>DockerMan</strong></div><Navigation onNavigate={() => setNavOpen(false)} /></Dialog>
      <AccountPanel open={accountOpen} onClose={() => { setAccountOpen(false); setAutoCheck(false) }} username={accountName} system={system} systemBusy={systemBusy} systemError={systemError} onRefresh={() => void refreshSystem()} onSystem={onSystem} onPassword={() => setPwdOpen(true)} onLogout={() => void logout()} logoutBusy={logoutBusy} onUpdateBusy={onUpdateBusy} autoCheck={autoCheck} />
      <Modal open={pwdOpen} title="修改密码" onClose={closePassword} closeDisabled={pwdBusy} footer={<><button type="button" className="btn btn-secondary" onClick={closePassword} disabled={pwdBusy}>取消</button><button type="submit" form="password-form" className="btn btn-primary" disabled={pwdBusy} aria-busy={pwdBusy}>{pwdBusy && <Icon name="loader" size={16} className="is-spinning" />}{pwdBusy ? '提交中…' : '确认修改'}</button></>}>
        <p className="text-muted modal-intro">为当前账号 <strong>{accountName}</strong> 设置新密码。</p>
        <form id="password-form" onSubmit={(e) => { e.preventDefault(); void changePassword() }}><fieldset className="plain-fieldset" disabled={pwdBusy}>
          <Field label="当前密码" htmlFor="pwd-old"><input id="pwd-old" type="password" className="input" autoComplete="current-password" value={pwdOld} onChange={(e) => setPwdOld(e.target.value)} required /></Field>
          <Field label="新密码" hint={`至少 ${MIN_PASSWORD_LENGTH} 个字符；现有长密码无需调整`} htmlFor="pwd-new"><input id="pwd-new" type="password" className="input" autoComplete="new-password" value={pwdNew} onChange={(e) => setPwdNew(e.target.value)} minLength={MIN_PASSWORD_LENGTH} required /></Field>
        </fieldset></form>
      </Modal>
      {toastStack}
    </div>
  )
}

function ToastStack({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  const [target, setTarget] = useState<Element | null>(null)
  useEffect(() => {
    const update = () => {
      const dialogs = document.querySelectorAll('dialog[open]')
      setTarget(document.activeElement?.closest('dialog[open]') ?? dialogs.item(dialogs.length - 1))
    }
    // Portals keep notices visible and announced above a native modal's inert background.
    const observer = new MutationObserver(update)
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] })
    document.addEventListener('focusin', update)
    update()
    return () => { observer.disconnect(); document.removeEventListener('focusin', update) }
  }, [])
  const content = <div className="toast-stack" aria-live="polite" aria-relevant="additions">{toasts.map((t) => <div key={t.id} className={`toast toast-${t.tone}`} role={t.tone === 'error' ? 'alert' : 'status'}><Icon name={t.tone === 'success' ? 'check' : t.tone === 'error' || t.tone === 'warning' ? 'alert' : 'info'} size={18} /><span>{t.message}</span><button type="button" className="icon-btn toast-close" onClick={() => onDismiss(t.id)} aria-label="关闭提示"><Icon name="close" size={15} /></button></div>)}</div>
  return target ? createPortal(content, target) : content
}
