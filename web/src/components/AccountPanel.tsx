import { useEffect, useState } from 'react'
import { api, ApiError, type HealthResp, type ReadyResp, type Run } from '../api'
import { notify } from '../lib'
import Drawer, { DetailRow, DetailSection } from './Drawer'
import { Field, Modal } from './Modal'
import Copyable from './Copyable'
import Icon from './Icon'
import StatusTag from './StatusTag'
import { DEFAULT_UPDATE_IMAGE, UPDATE_CHECK_WINDOW, isSystemInfo, readMonitor, updateOutcome, type SystemInfo, type UpdateReceipt } from './account'

interface Monitor {
  phase: 'checking' | 'timeout' | 'verified' | 'failed'
  before: SystemInfo
  runId: number | null
  run: Run | null
  sawDisconnect: boolean
  message: string
  started: number
}

export default function AccountPanel({ open, onClose, username, system, systemBusy, systemError, onRefresh, onSystem, onPassword, onLogout, logoutBusy, onUpdateBusy }: {
  open: boolean
  onClose: () => void
  username: string
  system: SystemInfo | null
  systemBusy: boolean
  systemError: string
  onRefresh: () => void
  onSystem: (info: SystemInfo) => void
  onPassword: () => void
  onLogout: () => void
  logoutBusy: boolean
  onUpdateBusy: (busy: boolean) => void
}) {
  const [updateOpen, setUpdateOpen] = useState(false)
  const [image, setImage] = useState(DEFAULT_UPDATE_IMAGE)
  const [privateImage, setPrivateImage] = useState(false)
  const [registryUser, setRegistryUser] = useState('')
  const [registryPassword, setRegistryPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [monitor, setMonitor] = useState<Monitor | null>(null)
  const [attempt, setAttempt] = useState(0)
  const checking = monitor?.phase === 'checking'
  const runId = monitor?.runId

  useEffect(() => {
    onUpdateBusy(submitting || checking)
    return () => onUpdateBusy(false)
  }, [submitting, checking, onUpdateBusy])

  useEffect(() => {
    if (!checking || !monitor) return
    let alive = true
    let timer = 0
    let controller: AbortController | null = null
    let sawDisconnect = monitor.sawDisconnect
    let lastRun = monitor.run
    const deadline = Date.now() + UPDATE_CHECK_WINDOW
    const timeout = () => {
      setMonitor((m) => m && { ...m, phase: 'timeout', sawDisconnect, run: lastRun, message: '本轮已检查约 180 秒，仍未确认更新后的服务重连。可继续检查；不会再次提交更新。' })
      notify('更新结果仍待确认，请在账户面板继续检查', 'warning')
    }
    const poll = async () => {
      if (Date.now() >= deadline) { timeout(); return }
      controller = new AbortController()
      const requestTimeout = window.setTimeout(() => controller?.abort(), 6000)
      const [health, ready, info, result] = await Promise.allSettled([
        readMonitor<HealthResp>('/api/health', controller.signal),
        readMonitor<ReadyResp>('/api/health/ready', controller.signal),
        readMonitor<unknown>('/api/system', controller.signal),
        runId ? readMonitor<Run>(`/api/runs/${encodeURIComponent(runId)}`, controller.signal) : Promise.resolve(null),
      ])
      window.clearTimeout(requestTimeout)
      if (!alive) return
      const healthy = health.status === 'fulfilled' && health.value?.status === 'alive'
        && ready.status === 'fulfilled' && ready.value?.status === 'ready' && ready.value?.docker === true
      const current = info.status === 'fulfilled' && isSystemInfo(info.value) ? info.value : null
      if (!healthy) sawDisconnect = true
      if (result.status === 'fulfilled' && result.value && typeof result.value.status === 'string' && typeof result.value.log === 'string') lastRun = result.value
      const outcome = updateOutcome({ healthy, before: monitor.before, current, runStatus: lastRun?.status })
      if (current) onSystem(current)
      let message = !healthy ? '服务暂时离线，正在等待存活检查与运行版本恢复；尚未确认更新成功。'
        : !current ? '服务存活，但运行版本尚未读取成功；继续检查登录状态与系统接口。'
        : sawDisconnect ? `服务连接已恢复，当前版本 ${current.version}；版本、构建提交或镜像变化尚未确认，继续检查更新结果。`
        : lastRun?.status === 'success' ? `服务在线，当前版本 ${current.version}；执行记录已完成，正在核实版本、构建提交或镜像变化。`
        : `服务在线，当前版本 ${current.version}；等待真实执行进度与更新后重连。`
      if (outcome === 'verified' && current) {
        message = runId === null ? `服务已重新连接并读取到版本 ${current.version}；提交回执未收到，请核对执行记录。`
          : `dockerman 已重新连接，运行版本 ${current.version}${monitor.before.version === current.version ? '（版本号未变化）' : `，更新前为 ${monitor.before.version}`}。`
        notify(message, runId === null ? 'info' : 'success')
      } else if (outcome === 'failed') {
        message = `更新执行${lastRun?.status === 'interrupted' ? '已中断，结果需核对' : '未成功'}${lastRun?.error ? `：${lastRun.error}` : '，请查看执行日志'}。`
        notify(message, 'error')
      }
      setMonitor((m) => m && { ...m, phase: outcome === 'waiting' ? 'checking' : outcome, sawDisconnect, run: lastRun, message })
      if (outcome !== 'waiting') return
      if (Date.now() >= deadline) { timeout(); return }
      timer = window.setTimeout(() => void poll(), 2000)
    }
    void poll()
    return () => { alive = false; window.clearTimeout(timer); controller?.abort() }
    // Monitor progress updates do not restart the bounded polling window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checking, runId, attempt, onSystem])

  function clearCredentials() { setRegistryUser(''); setRegistryPassword(''); setPrivateImage(false) }
  function closeUpdate() { if (!submitting) { setUpdateOpen(false); clearCredentials() } }
  function openUpdate() {
    if (!checking && monitor?.phase !== 'timeout') { setMonitor(null); setSubmitError(''); setImage(DEFAULT_UPDATE_IMAGE); clearCredentials() }
    setUpdateOpen(true)
  }
  async function submitUpdate() {
    if (submitting || checking || !system || system.self_update?.available !== true) return
    if (!image.trim()) { setSubmitError('请填写 dockerman 镜像引用'); return }
    if (privateImage && (!registryUser.trim() || !registryPassword)) { setSubmitError('请填写一次性仓库用户名和密码 / PAT'); return }
    const before = system
    const body = { image: image.trim(), ...(privateImage ? { registry_username: registryUser.trim(), registry_password: registryPassword } : {}) }
    setSubmitting(true); setSubmitError(''); clearCredentials()
    try {
      const receipt = await api.post<UpdateReceipt>('/api/system/update', body)
      if (!Number.isSafeInteger(receipt.run_id) || receipt.run_id <= 0 || typeof receipt.restarting !== 'boolean') throw new Error('更新回执格式异常，请核对执行记录后再操作')
      setMonitor({ phase: 'checking', before, runId: receipt.run_id, run: null, sawDisconnect: false, message: '更新请求已接收，正在读取执行日志并等待更新后的服务重连。', started: Date.now() })
    } catch (e) {
      if (e instanceof ApiError && e.status !== 0) setSubmitError(e.message)
      else setMonitor({ phase: 'checking', before, runId: null, run: null, sawDisconnect: false, message: '提交回执未取得，结果待核实；正在检查存活与版本，请勿重复提交更新。', started: Date.now() })
    } finally { setSubmitting(false) }
  }

  return (
    <>
      <Drawer open={open} title="账户与关于" onClose={onClose} footer={<button type="button" className="btn btn-secondary" onClick={onLogout} disabled={logoutBusy || submitting || checking} aria-busy={logoutBusy}><Icon name="logout" size={16} />{logoutBusy ? '正在退出…' : '退出登录'}</button>}>
        <div className="account-profile"><span className="account-avatar"><Icon name="user" size={24} /></span><div><span className="eyebrow">当前账号</span><h2>{username}</h2><p className="text-muted small">单管理员 · 当前宿主机 Docker 工作区</p></div></div>
        <button type="button" className="btn btn-secondary" onClick={onPassword}><Icon name="key" size={16} />修改密码</button>
        <DetailSection title="运行信息">
          <dl>
            <DetailRow label="dockerman 版本">{system?.version || '尚未获取'}</DetailRow>
            <DetailRow label="构建提交">{system?.commit ? <Copyable value={system.commit} truncate={16} /> : '尚未获取'}</DetailRow>
            <DetailRow label="当前镜像">{system?.self_update?.current_image ? <Copyable value={system.self_update.current_image} /> : '尚未获取'}</DetailRow>
            <DetailRow label="管理器容器">{system?.self_update?.container_name || '尚未获取'}</DetailRow>
          </dl>
          {systemError && <p className="callout callout-warn" role="status">{systemError}</p>}
          <button type="button" className="link-btn refresh-link" onClick={onRefresh} disabled={systemBusy} aria-busy={systemBusy}><Icon name="refresh" size={14} className={systemBusy ? 'is-spinning' : ''} />{systemBusy ? '读取中…' : '重新读取运行信息'}</button>
        </DetailSection>
        <section className="update-card">
          <Icon name="download" size={22} />
          <h3>更新管理器</h3>
          <p className="text-muted">只更新 dockerman 自身，不会批量更新业务容器或 Compose 项目。</p>
          <button type="button" className="btn btn-primary btn-block" onClick={openUpdate} disabled={(!checking && monitor?.phase !== 'timeout' && system?.self_update?.available !== true) || submitting}><Icon name={checking ? 'loader' : 'download'} size={16} className={checking ? 'is-spinning' : ''} />更新 dockerman</button>
          {system?.self_update?.available !== true && !checking && <p className="small text-muted">{system?.self_update?.reason || '当前未开放自动更新，请重新读取运行信息。'}</p>}
          {monitor && <div className={`callout ${monitor.phase === 'failed' ? 'callout-danger' : 'callout-info'}`} role="status">{monitor.message}<button type="button" className="link-btn" onClick={() => setUpdateOpen(true)}>查看更新进度</button></div>}
        </section>
      </Drawer>

      <Modal open={updateOpen} title="更新 dockerman" onClose={closeUpdate} closeDisabled={submitting} footer={monitor ? <>
        <button type="button" className="btn btn-secondary" onClick={closeUpdate}>{checking ? '收起，后台继续检查' : '关闭'}</button>
        {monitor.phase === 'timeout' && <button type="button" className="btn btn-primary" onClick={() => { setMonitor((m) => m && { ...m, phase: 'checking', started: Date.now() }); setAttempt((n) => n + 1) }}><Icon name="refresh" size={16} />继续检查</button>}
        {monitor.phase === 'verified' && <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>重新加载工作区</button>}
      </> : <>
        <button type="button" className="btn btn-secondary" onClick={closeUpdate} disabled={submitting}>取消</button>
        <button type="submit" form="self-update-form" className="btn btn-primary" disabled={submitting || system?.self_update?.available !== true} aria-busy={submitting}><Icon name={submitting ? 'loader' : 'download'} size={16} className={submitting ? 'is-spinning' : ''} />{submitting ? '正在提交…' : '确认更新管理器'}</button>
      </>}>
        {monitor ? <div className="update-progress">
          <div className={`callout ${monitor.phase === 'failed' ? 'callout-danger' : monitor.phase === 'timeout' ? 'callout-warn' : 'callout-info'}`} role="status"><Icon name={checking ? 'loader' : monitor.phase === 'verified' ? 'check' : 'alert'} size={20} className={checking ? 'is-spinning' : ''} /><p>{monitor.message}</p></div>
          <dl><DetailRow label="更新前版本">{monitor.before.version}</DetailRow><DetailRow label="当前运行版本">{system?.version || '尚未读取'}</DetailRow><DetailRow label="执行记录">{monitor.runId ? `#${monitor.runId}` : '提交回执未取得'}</DetailRow><DetailRow label="当前检查时长">{Math.max(0, Math.floor((Date.now() - monitor.started) / 1000))} 秒</DetailRow>{monitor.run && <DetailRow label="执行状态"><StatusTag value={monitor.run.status} /></DetailRow>}</dl>
          {monitor.run && <pre className="log-body static-log">{monitor.run.log || '等待后端日志…'}</pre>}
          <p className="small text-muted">短暂断线或执行接手记录不作为更新完成证据。只有服务与 Docker 后端就绪、更新助手已结束，且版本、构建提交、实际镜像或容器身份变化，才确认更新后的重连。继续检查只发起查询，不重复更新。</p>
        </div> : <form id="self-update-form" onSubmit={(e) => { e.preventDefault(); void submitUpdate() }}>
          <div className="callout callout-warn">将替换 dockerman 自身容器，<strong>保留现有挂载、配置与持久化数据</strong>。期间管理界面会短暂中断，后台任务与重连结果将持续检查。</div>
          <dl className="update-summary"><DetailRow label="当前版本">{system?.version || '尚未获取'}</DetailRow><DetailRow label="更新对象">{system?.self_update?.container_name || 'dockerman 自身'}</DetailRow></dl>
          <fieldset className="plain-fieldset" disabled={submitting}>
            <Field label="目标 dockerman 镜像" hint="确认此镜像为 dockerman 管理器镜像" htmlFor="update-image"><input id="update-image" className="input mono" value={image} onChange={(e) => setImage(e.target.value)} required /></Field>
            <label className="check-row"><input type="checkbox" checked={privateImage} onChange={(e) => { setPrivateImage(e.target.checked); if (!e.target.checked) clearCredentials() }} />使用一次性私有镜像凭据</label>
            {privateImage && <div className="form-grid">
              <Field label="仓库用户名" htmlFor="registry-user"><input id="registry-user" className="input" value={registryUser} onChange={(e) => setRegistryUser(e.target.value)} autoComplete="off" required /></Field>
              <Field label="仓库密码 / PAT" htmlFor="registry-password"><input id="registry-password" className="input" type="password" value={registryPassword} onChange={(e) => setRegistryPassword(e.target.value)} autoComplete="off" required /></Field>
            </div>}
            <p className="small text-muted">凭据仅随本次更新发送；提交或关闭即从表单清除，不写入浏览器存储。</p>
          </fieldset>
          {submitError && <p className="callout callout-danger" role="alert">{submitError}</p>}
        </form>}
      </Modal>
    </>
  )
}
