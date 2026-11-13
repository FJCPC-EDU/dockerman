import { useState } from 'react'
import { api, setCsrf, type AuthStatus, type LoginResp, type OkResp } from '../api'
import { Field } from '../components/Modal'
import Icon from '../components/Icon'
import { MIN_PASSWORD_LENGTH } from '../components/account'

export default function Login({ status, onSuccess }: { status: AuthStatus | null; onSuccess: () => void | Promise<void> }) {
  const [mode, setMode] = useState<'login' | 'init'>(status && !status.initialized ? 'init' : 'login')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const initializing = mode === 'init'

  async function submit() {
    if (busy) return
    if (initializing && password.length < MIN_PASSWORD_LENGTH) { setMessage(`密码至少需要 ${MIN_PASSWORD_LENGTH} 个字符`); setFailed(true); return }
    setBusy(true); setMessage(''); setFailed(false)
    try {
      if (initializing) {
        await api.post<OkResp>('/api/auth/init', { token, username, password })
        setMode('login'); setPassword(''); setToken('')
        setMessage('初始化完成，请使用刚设置的账号登录。')
      } else {
        const r = await api.post<LoginResp>('/api/auth/login', { username, password })
        setCsrf(r.csrf || '')
        setMessage('登录成功，正在进入工作区…')
      }
      await onSuccess()
    } catch (e) { setMessage(e instanceof Error ? e.message : initializing ? '初始化未成功' : '登录未成功'); setFailed(true) }
    finally { setBusy(false) }
  }

  return (
    <main className="login-page">
      <div className="login-layout">
        <section className="login-overview" aria-label="dockerman 简介">
          <div className="login-brand"><img src="/dockerman-icon.png" alt="" /><span>dockerman</span></div>
          <div className="login-overview-copy"><span className="eyebrow">YOUR DOCKER WORKSPACE</span><h1>让容器管理<br />回归清晰有序。</h1><p>在一个工作区掌握容器、Compose 项目、定时任务与宿主机资源。</p></div>
          <ul className="login-feature-list"><li><Icon name="container" /><span>九个管理功能，一个轻量工作区</span></li><li><Icon name="clock" /><span>真实运行状态与任务执行记录</span></li><li><Icon name="lock" /><span>单管理员会话与 CSRF 校验</span></li></ul>
          <span className="login-overview-foot">单机 Docker 管理器</span>
        </section>
        <section className="login-card" aria-labelledby="login-heading">
          <span className="login-mode-icon"><Icon name={initializing ? 'key' : 'lock'} size={24} /></span>
          <div><span className="eyebrow">{initializing ? '首次使用' : '管理员登录'}</span><h2 id="login-heading">{initializing ? '创建你的工作区' : '欢迎回来'}</h2><p className="text-muted">{initializing ? '使用一次性令牌设置管理员账号。' : '登录后管理当前宿主机的 Docker 资源。'}</p></div>
          {initializing && <div className="callout callout-info">从容器内读取一次性令牌：<code className="bootstrap-command">docker exec dockerman cat /data/bootstrap-token</code>填入下方令牌后完成初始化，令牌仅使用一次。</div>}
          <form onSubmit={(e) => { e.preventDefault(); void submit() }} aria-busy={busy}>
            <fieldset className="plain-fieldset" disabled={busy}>
              {initializing && <Field label="一次性令牌" htmlFor="lg-token"><input id="lg-token" className="input" value={token} onChange={(e) => setToken(e.target.value)} required autoComplete="off" spellCheck={false} /></Field>}
              <Field label="用户名" htmlFor="lg-user"><input id="lg-user" className="input" value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="username" autoFocus /></Field>
              <Field label="密码" hint={initializing ? `至少 ${MIN_PASSWORD_LENGTH} 个字符` : undefined} htmlFor="lg-pwd"><input id="lg-pwd" type="password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={initializing ? MIN_PASSWORD_LENGTH : undefined} autoComplete={initializing ? 'new-password' : 'current-password'} /></Field>
            </fieldset>
            {message && <div className={`login-msg ${failed ? 'text-danger' : ''}`} role={failed ? 'alert' : 'status'}>{message}</div>}
            <button type="submit" className="btn btn-primary btn-block login-submit" disabled={busy} aria-busy={busy}><Icon name={busy ? 'loader' : initializing ? 'key' : 'chevronRight'} size={18} className={busy ? 'is-spinning' : ''} />{busy ? '处理中…' : initializing ? '初始化工作区' : '登录工作区'}</button>
          </form>
          {status && !status.initialized && <div className="login-switch"><button type="button" className="link-btn" disabled={busy} onClick={() => { setMode(initializing ? 'login' : 'init'); setMessage(''); setPassword(''); setToken('') }}>{initializing ? '返回登录' : '首次初始化'}</button></div>}
          <p className="login-foot text-muted"><Icon name="lock" size={14} />会话通过 Cookie 保持；密码修改入口位于登录后的账户面板。</p>
        </section>
      </div>
    </main>
  )
}
