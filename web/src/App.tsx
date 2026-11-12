import { useCallback, useEffect, useState } from 'react'
import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { api, configureApi, setCsrf, type AuthStatus, type OkResp } from './api'
import { notify, subscribeNotice, type Tone } from './lib'
import { Field, Modal } from './components/Modal'
import Login from './pages/Login'
import NotFound, { Forbidden } from './pages/NotFound'
import Dashboard from './pages/Dashboard'
import Tasks from './pages/Tasks'
import Compose from './pages/Compose'
import Containers from './pages/Containers'
import Images from './pages/Images'
import Volumes from './pages/Volumes'
import Ports from './pages/Ports'
import Cleanup from './pages/Cleanup'
import Notify from './pages/Notify'

const NAV = [
  { to: '/', label: '仪表盘', icon: '▦', end: true },
  { to: '/tasks', label: '定时任务', icon: '◷' },
  { to: '/compose', label: 'Compose', icon: '▤' },
  { to: '/containers', label: '容器', icon: '▣' },
  { to: '/images', label: '镜像', icon: '◈' },
  { to: '/volumes', label: '数据卷', icon: '▥' },
  { to: '/ports', label: '端口', icon: '⇄' },
  { to: '/cleanup', label: '空间清理', icon: '⌫' },
  { to: '/notify', label: '通知设置', icon: '✉' },
]

interface Toast { id: number; message: string; tone: Tone }

export default function App() {
  const [status, setStatus] = useState<AuthStatus | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [authError, setAuthError] = useState(false)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [navOpen, setNavOpen] = useState(false)
  const [pwdOpen, setPwdOpen] = useState(false)
  const [pwdOld, setPwdOld] = useState('')
  const [pwdNew, setPwdNew] = useState('')
  const [pwdBusy, setPwdBusy] = useState(false)
  const location = useLocation()

  const refresh = useCallback(async () => {
    setAuthLoading(true)
    try {
      const s = await api.post<AuthStatus>('/api/auth/status')
      setCsrf(s.csrf || '')
      setStatus(s)
      setAuthError(false)
    } catch {
      setAuthError(true)
      setStatus(null)
    } finally {
      setAuthLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    let id = 0
    return subscribeNotice((message, tone) => {
      const t = { id: ++id, message, tone }
      setToasts((prev) => [...prev.slice(-3), t])
      window.setTimeout(() => setToasts((prev) => prev.filter((x) => x.id !== t.id)), 4500)
    })
  }, [])

  useEffect(() => {
    configureApi({
      onUnauthorized: () => setStatus((s) => s ? { ...s, authenticated: false, csrf: '' } : null),
      onNotice: (m, t) => notify(m, t),
    })
  }, [])

  useEffect(() => { setNavOpen(false) }, [location.pathname])

  async function logout() {
    try {
      await api.post<OkResp>('/api/auth/logout')
      setCsrf('')
      await refresh()
      notify('已退出登录', 'info')
    } catch { notify('退出登录失败', 'error') }
  }

  async function changePassword() {
    if (!pwdOld || pwdNew.length < 10) {
      notify('请填写旧密码，新密码至少 10 位', 'warning')
      return
    }
    setPwdBusy(true)
    try {
      await api.post<OkResp>('/api/auth/password', { old: pwdOld, new: pwdNew })
      notify('密码已修改', 'success')
      setPwdOpen(false)
      setPwdOld('')
      setPwdNew('')
    } catch {
      notify('密码修改失败，请检查旧密码', 'error')
    } finally {
      setPwdBusy(false)
    }
  }

  if (authLoading && !status) {
    return <div className="app-boot"><div className="boot-mark">dockerman</div><p>正在连接后端服务…</p></div>
  }
  if (authError) {
    return (
      <div className="app-boot">
        <div className="boot-mark">dockerman</div>
        <h2>连接断开</h2>
        <p>无法连接后端服务，请确认 dockerman 已启动并且 /api 可访问。</p>
        <button type="button" className="btn btn-primary" onClick={() => void refresh()}>重试连接</button>
      </div>
    )
  }
  if (!status || !status.authenticated) {
    return (
      <>
        <Login status={status} onSuccess={refresh} />
        <ToastStack toasts={toasts} />
      </>
    )
  }

  return (
    <div className={`app-shell ${navOpen ? 'nav-open' : ''}`}>
      <aside className="sidebar" aria-label="主导航">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">◧</span>
          <span className="brand-name">dockerman</span>
        </div>
        <nav className="nav-list">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}
            >
              <span className="nav-icon" aria-hidden="true">{n.icon}</span>
              <span>{n.label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-foot">
          <span className="text-muted">Docker 管理面板</span>
          <span className="text-muted">数据均来自真实后端</span>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <button
            type="button"
            className="icon-btn nav-toggle"
            onClick={() => setNavOpen((v) => !v)}
            aria-label="切换侧边栏"
            aria-expanded={navOpen}
          >☰</button>
          <div className="topbar-title">{NAV.find((n) => n.to === location.pathname)?.label ?? 'dockerman'}</div>
          <div className="topbar-actions">
            <span className="account-chip"><span aria-hidden="true">◉</span> 已登录账号</span>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPwdOpen(true)}>修改密码</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void logout()}>登出</button>
          </div>
        </header>
        <main className="page" id="main">
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/compose" element={<Compose />} />
            <Route path="/containers" element={<Containers />} />
            <Route path="/images" element={<Images />} />
            <Route path="/volumes" element={<Volumes />} />
            <Route path="/ports" element={<Ports />} />
            <Route path="/cleanup" element={<Cleanup />} />
            <Route path="/notify" element={<Notify />} />
            <Route path="/forbidden" element={<Forbidden />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </main>
      </div>

      <Modal
        open={pwdOpen}
        title="修改密码"
        onClose={() => setPwdOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setPwdOpen(false)}>取消</button>
            <button type="button" className="btn btn-primary" onClick={() => void changePassword()} disabled={pwdBusy}>
              {pwdBusy ? '提交中…' : '确认修改'}
            </button>
          </>
        }
      >
        <Field label="当前密码" htmlFor="pwd-old">
          <input id="pwd-old" type="password" className="input" autoComplete="current-password" value={pwdOld} onChange={(e) => setPwdOld(e.target.value)} />
        </Field>
        <Field label="新密码" hint="至少 10 位字符" htmlFor="pwd-new">
          <input id="pwd-new" type="password" className="input" autoComplete="new-password" value={pwdNew} onChange={(e) => setPwdNew(e.target.value)} />
        </Field>
      </Modal>
      <ToastStack toasts={toasts} />
    </div>
  )
}

function ToastStack({ toasts }: { toasts: Toast[] }) {
  return (
    <div className="toast-stack" aria-live="assertive">
      {toasts.map((t) => <div key={t.id} className={`toast toast-${t.tone}`}>{t.message}</div>)}
    </div>
  )
}
