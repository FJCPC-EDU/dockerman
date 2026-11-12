import { useState } from 'react'
import { api, setCsrf, type AuthStatus, type LoginResp, type OkResp } from '../api'
import { Field } from '../components/Modal'

export default function Login({ status, onSuccess }: {
  status: AuthStatus | null
  onSuccess: () => void
}) {
  const [mode, setMode] = useState<'login' | 'init' | 'password'>(status && !status.initialized ? 'init' : 'login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState('')
  const [oldPwd, setOldPwd] = useState('')
  const [newPwd, setNewPwd] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  async function login() {
    setBusy(true); setMsg('')
    try {
      const r = await api.post<LoginResp>('/api/auth/login', { username, password })
      setCsrf(r.csrf || '')
      setMsg('登录成功')
      onSuccess()
    } catch (e) { setMsg(e instanceof Error ? e.message : '登录失败') }
    finally { setBusy(false) }
  }

  async function init() {
    if (password.length < 10) { setMsg('密码至少需要 10 位'); return }
    setBusy(true); setMsg('')
    try {
      await api.post<OkResp>('/api/auth/init', { token, username, password })
      setMsg('初始化完成，请登录')
      setMode('login')
      setPassword('')
      onSuccess()
    } catch (e) { setMsg(e instanceof Error ? e.message : '初始化失败') }
    finally { setBusy(false) }
  }

  async function changePwd() {
    if (password.length < 10) { setMsg('新密码至少需要 10 位'); return }
    if (password !== newPwd) { setMsg('两次输入的新密码不一致'); return }
    setBusy(true); setMsg('')
    try {
      await api.post<OkResp>('/api/auth/password', { old: oldPwd, new: password })
      setMsg('密码已修改，请登录')
      setMode('login')
    } catch (e) { setMsg(e instanceof Error ? e.message : '修改失败') }
    finally { setBusy(false) }
  }

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-brand"><span aria-hidden="true">◧</span> dockerman</div>
        <p className="text-muted">Docker 管理面板 · 请使用账号登录</p>
        <h2>{mode === 'init' ? '首次初始化' : mode === 'password' ? '修改密码' : '登录'}</h2>

        {mode === 'init' && (
          <div className="callout callout-info">
            首次使用需读取容器内的 <code>/data/bootstrap-token</code> 一次性令牌（例如
            <code> docker exec dockerman cat /data/bootstrap-token</code>），填入下方令牌框完成初始化。令牌仅可使用一次。
          </div>
        )}

        <form onSubmit={(e) => { e.preventDefault(); void (mode === 'init' ? init() : mode === 'login' ? login() : changePwd()) }}>
          {mode === 'init' && (
            <Field label="一次性令牌" htmlFor="lg-token">
              <input id="lg-token" className="input" value={token} onChange={(e) => setToken(e.target.value)} required autoComplete="off" />
            </Field>
          )}
          {(mode === 'init' || mode === 'login') && (
            <Field label="用户名" htmlFor="lg-user">
              <input id="lg-user" className="input" value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="username" autoFocus />
            </Field>
          )}
          {mode === 'password' && (
            <Field label="旧密码" htmlFor="lg-old">
              <input id="lg-old" type="password" className="input" value={oldPwd} onChange={(e) => setOldPwd(e.target.value)} required autoComplete="current-password" />
            </Field>
          )}
          <Field label={mode === 'password' ? '新密码' : '密码'} hint={mode !== 'login' ? '至少 10 位字符' : undefined} htmlFor="lg-pwd">
            <input
              id="lg-pwd" type="password" className="input" value={password}
              onChange={(e) => setPassword(e.target.value)} required
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </Field>
          {mode === 'password' && (
            <Field label="确认新密码" htmlFor="lg-new">
              <input id="lg-new" type="password" className="input" value={newPwd} onChange={(e) => setNewPwd(e.target.value)} required autoComplete="new-password" />
            </Field>
          )}
          {msg && <div className="login-msg" role="status">{msg}</div>}
          <button type="submit" className="btn btn-primary btn-block" disabled={busy}>
            {busy ? '处理中…' : mode === 'init' ? '初始化' : mode === 'login' ? '登录' : '确认修改'}
          </button>
        </form>

        <div className="login-switch">
          {mode !== 'login' && <button type="button" className="link-btn" onClick={() => { setMode('login'); setMsg('') }}>返回登录</button>}
          {mode === 'login' && <button type="button" className="link-btn" onClick={() => { setMode('password'); setMsg('') }}>修改密码</button>}
          {mode === 'login' && status && !status.initialized && (
            <button type="button" className="link-btn" onClick={() => { setMode('init'); setMsg('') }}>首次初始化</button>
          )}
        </div>
        <div className="login-foot text-muted">
          会话使用 Cookie 保持；写操作自动携带 X-CSRF-Token。
        </div>
      </div>
    </div>
  )
}
