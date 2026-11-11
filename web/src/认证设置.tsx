import { useEffect, useState } from 'react'
import { api, 设认证令牌 } from './api'
import { 图标 } from './icons'

// 登录认证设置(opt-in,默认关闭)。关闭时所有链路不受影响。
export function 认证设置({ on提示 }: { on提示: (s: string) => void }) {
  const [启用, 设启用] = useState(false)
  const [用户名, 设用户名] = useState('admin')
  const [旧密码, 设旧密码] = useState('')
  const [新密码, 设新密码] = useState('')
  const [改用户名值, 设改用户名值] = useState('admin')
  const [确认密码, 设确认密码] = useState('')
  const [忙, 设忙] = useState('')

  const 读 = async () => {
    try {
      const c = await api.读认证配置()
      设启用(c.enabled); 设用户名(c.username); 设改用户名值(c.username)
    } catch { /* 忽略 */ }
  }
  useEffect(() => { void 读() }, [])

  async function 切启用() {
    if (启用) {
      if (!window.confirm('关闭登录认证后,任何人都可直接访问面板。确定关闭?')) return
      设忙('toggle')
      try {
        const r = await api.写认证配置({ enabled: false })
        设认证令牌('')
        on提示(r.message)
        await 读()
      } catch (e) { on提示('操作失败: ' + (e as Error).message) }
      finally { 设忙('') }
      return
    }
    // 启用:要求输入用户名与密码
    if (新密码.length < 6) { on提示('启用认证需设置至少 6 位密码'); return }
    设忙('toggle')
    try {
      const r = await api.写认证配置({ enabled: true, username: 用户名, password: 新密码 })
      if (r.token) 设认证令牌(r.token)
      on提示(r.message + ' · 请牢记密码')
      设新密码('')
      await 读()
    } catch (e) { on提示('操作失败: ' + (e as Error).message) }
    finally { 设忙('') }
  }

  async function 提交改密码() {
    if (新密码.length < 6) { on提示('新密码至少 6 位'); return }
    设忙('pwd')
    try {
      const r = await api.改密码(旧密码, 新密码)
      if (r.token) 设认证令牌(r.token)
      on提示(r.message); 设旧密码(''); 设新密码('')
    } catch (e) { on提示('修改失败: ' + (e as Error).message) }
    finally { 设忙('') }
  }

  async function 提交改用户名() {
    设忙('user')
    try {
      const r = await api.改用户名(改用户名值, 确认密码)
      if (r.token) 设认证令牌(r.token)
      on提示(r.message); 设确认密码('')
      await 读()
    } catch (e) { on提示('修改失败: ' + (e as Error).message) }
    finally { 设忙('') }
  }

  return <div>
    <div className="setting-hint" style={{ marginBottom: 10 }}>
      可选的安全门禁,默认关闭。启用后需要登录才能访问面板与所有接口;关闭时一切照旧。
    </div>
    <label className="setting-row" style={{ cursor: 'pointer' }}>
      <div><div className="setting-label">启用登录认证</div>
        <div className="setting-hint">当前:{启用 ? '已启用' : '未启用'}</div></div>
      <input type="checkbox" checked={启用} disabled={!!忙} aria-label="启用登录认证" onChange={() => void 切启用()} />
    </label>

    {!启用 ? <div className="form-field" style={{ marginTop: 8 }}>
      <div className="form-label">启用时设置</div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        <input className="input" placeholder="用户名" aria-label="认证用户名" value={用户名} onChange={e => 设用户名(e.target.value)} />
        <input className="input" type="password" placeholder="密码(至少 6 位)" aria-label="认证新密码" value={新密码}
          onChange={e => 设新密码(e.target.value)} />
      </div>
      <div className="setting-hint" style={{ marginTop: 4 }}>填好后勾选上方开关即启用</div>
    </div> : <>
      <div className="form-field" style={{ marginTop: 8, padding: 10, background: 'var(--bg-soft)', borderRadius: 8 }}>
        <div className="form-label">修改密码</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <input className="input" type="password" placeholder="原密码" aria-label="原密码" value={旧密码} onChange={e => 设旧密码(e.target.value)} />
          <input className="input" type="password" placeholder="新密码" aria-label="改密码新密码" value={新密码} onChange={e => 设新密码(e.target.value)} />
        </div>
        <button className="btn" style={{ marginTop: 8 }} disabled={忙 === 'pwd'} onClick={() => void 提交改密码()}>
          {忙 === 'pwd' ? '提交中…' : '修改密码'}</button>
      </div>
      <div className="form-field" style={{ marginTop: 8, padding: 10, background: 'var(--bg-soft)', borderRadius: 8 }}>
        <div className="form-label">修改用户名</div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <input className="input" placeholder="新用户名" aria-label="新用户名" value={改用户名值} onChange={e => 设改用户名值(e.target.value)} />
          <input className="input" type="password" placeholder="当前密码" aria-label="确认密码" value={确认密码} onChange={e => 设确认密码(e.target.value)} />
        </div>
        <button className="btn" style={{ marginTop: 8 }} disabled={忙 === 'user'} onClick={() => void 提交改用户名()}>
          {忙 === 'user' ? '提交中…' : '修改用户名'}</button>
      </div>
      <div className="form-field" style={{ marginTop: 8 }}>
        <button className="btn" onClick={async () => {
          await api.登出().catch(() => {})
          设认证令牌('')
          on提示('已退出登录')
          window.dispatchEvent(new Event('dockerman:unauthorized'))
        }}><图标 名="盾" 尺寸={13} />退出登录</button>
      </div>
    </>}
  </div>
}