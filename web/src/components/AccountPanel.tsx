import { useEffect, useRef, useState } from 'react'
import { api, ApiError, type HealthResp, type ReadyResp, type Run } from '../api'
import { fmtTime, notify } from '../lib'
import Drawer, { DetailRow, DetailSection } from './Drawer'
import { Field, Modal } from './Modal'
import Copyable from './Copyable'
import Icon from './Icon'
import StatusTag from './StatusTag'
import { DEFAULT_UPDATE_IMAGE, UPDATE_CHECK_WINDOW, defaultUpdateImage, isSystemInfo, isSelfUpdateCheck, canApplySelfUpdate, readMonitor, updateOutcome, type SelfUpdateCheck, type SystemInfo, type UpdateReceipt } from './account'

interface Monitor {
  phase: 'checking' | 'timeout' | 'verified' | 'failed'
  before: SystemInfo
  expectedImageID: string
  runId: number | null
  run: Run | null
  sawDisconnect: boolean
  message: string
  started: number
}

export default function AccountPanel({ open, onClose, username, system, systemBusy, systemError, onRefresh, onSystem, onPassword, onLogout, logoutBusy, onUpdateBusy, autoCheck = false }: {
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
  autoCheck?: boolean
}) {
  const [updateOpen, setUpdateOpen] = useState(false)
  const [image, setImage] = useState(DEFAULT_UPDATE_IMAGE)
  const [privateImage, setPrivateImage] = useState(false)
  const [registryUser, setRegistryUser] = useState('')
  const [registryPassword, setRegistryPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [checkBusy, setCheckBusy] = useState(false)
  const [checked, setChecked] = useState<{ target: string; result: SelfUpdateCheck } | null>(null)
  const checkGeneration = useRef(0)
  const submissionPending = useRef(false)
  const autoRan = useRef(false)
  const [submitError, setSubmitError] = useState('')
  const [monitor, setMonitor] = useState<Monitor | null>(null)
  const [attempt, setAttempt] = useState(0)
  const checking = monitor?.phase === 'checking'
  const runId = monitor?.runId
  const canUpdate = !!checked && checked.target === image.trim() && canApplySelfUpdate(checked.result, system)

  useEffect(() => () => { checkGeneration.current++ }, [])
  useEffect(() => {
    onUpdateBusy(submitting || checking || checkBusy)
    return () => onUpdateBusy(false)
  }, [submitting, checking, checkBusy, onUpdateBusy])

  useEffect(() => {
    if (!checking || !monitor) return
    let alive = true
    let timer = 0
    let controller: AbortController | null = null
    let sawDisconnect = monitor.sawDisconnect
    let lastRun = monitor.run
    const deadline = Date.now() + UPDATE_CHECK_WINDOW
    const timeout = () => {
      setMonitor((m) => m && { ...m, phase: 'timeout', sawDisconnect, run: lastRun, message: '本轮已检查约 180 秒，仍未确认已检查的目标镜像上线。可继续检查；不会再次提交更新。' })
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
      const outcome = updateOutcome({ healthy, before: monitor.before, current, runStatus: lastRun?.status, expectedImageID: monitor.expectedImageID })
      if (current) onSystem(current)
      let message = !healthy ? '服务暂时离线，正在等待存活检查与目标镜像恢复；尚未确认更新成功。'
        : !current ? '服务存活，但运行镜像尚未读取成功；继续检查登录状态与系统接口。'
        : current.self_update?.current_image_id !== monitor.expectedImageID ? `服务在线，当前版本 ${current.version}；实际镜像尚未命中已检查的目标，继续核验。`
        : `目标镜像已运行，当前版本 ${current.version}；等待更新助手结束与后端就绪。`
      if (outcome === 'verified' && current) {
        message = runId === null ? `服务已重新连接并运行已检查的目标镜像，版本 ${current.version}；提交回执未收到，请核对执行记录。`
          : `DockerMan 已重新连接并运行已检查的目标镜像，版本 ${current.version}${monitor.before.version === current.version ? '（版本号未变化）' : `，更新前为 ${monitor.before.version}`}。`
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
  function invalidateCheck() { checkGeneration.current++; setChecked(null); setCheckBusy(false); setSubmitError('') }
  function closeUpdate() { if (!submitting) { setUpdateOpen(false); invalidateCheck(); clearCredentials() } }
  async function checkForUpdate(target: string, registry_username: string, registry_password: string) {
    if (checkBusy || submissionPending.current || checking || system?.self_update?.available !== true) return
    target = target.trim()
    if (!target) { setSubmitError('请填写 DockerMan 镜像引用'); return }
    if ((registry_username === '') !== (registry_password === '')) { setSubmitError('请填写一次性仓库用户名和密码 / PAT'); return }
    const generation = ++checkGeneration.current
    setCheckBusy(true); setChecked(null); setSubmitError('')
    try {
      const result = await api.post<unknown>('/api/system/update/check', { image: target, ...(registry_username ? { registry_username, registry_password } : {}) })
      if (generation !== checkGeneration.current) return
      if (!isSelfUpdateCheck(result)) throw new Error('更新检查响应格式异常，更新状态未知')
      setChecked({ target, result }); onRefresh()
    } catch (e) {
      if (generation === checkGeneration.current) setSubmitError(`检查未成功，更新状态未知：${e instanceof Error ? e.message : '请重试检查'}`)
    } finally { if (generation === checkGeneration.current) setCheckBusy(false) }
  }
  function openUpdate() {
    setUpdateOpen(true)
    if (checking || monitor?.phase === 'timeout' || submissionPending.current) return
    const target = defaultUpdateImage(system)
    setMonitor(null); setImage(target); invalidateCheck(); clearCredentials()
    void checkForUpdate(target, '', '')
  }
  useEffect(() => {
    if (!open) { autoRan.current = false; return }
    if (!autoCheck || autoRan.current) return
    autoRan.current = true
    openUpdate()
    // Opening from the sidebar notice should check exactly once per open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, autoCheck])
  async function submitUpdate() {
    if (submissionPending.current || checkBusy || checking || !system || !checked) return
    if (!canUpdate) { setSubmitError('请先重新读取运行信息并检查更新'); return }
    if (privateImage && (!registryUser.trim() || !registryPassword)) { setSubmitError('请填写一次性仓库用户名和密码 / PAT'); return }
    const before = system, expectedImageID = checked.result.remote_image_id
    const body = { image: image.trim(), expected_container_id: checked.result.container_id, expected_current_image_id: checked.result.current_image_id, expected_remote_image_id: expectedImageID, ...(privateImage ? { registry_username: registryUser.trim(), registry_password: registryPassword } : {}) }
    submissionPending.current = true
    setSubmitting(true); invalidateCheck(); clearCredentials()
    try {
      const receipt = await api.post<UpdateReceipt>('/api/system/update', body)
      if (!Number.isSafeInteger(receipt.run_id) || receipt.run_id <= 0 || receipt.restarting !== true) throw new Error('更新回执格式异常，请核对执行记录后再操作')
      setMonitor({ phase: 'checking', before, expectedImageID, runId: receipt.run_id, run: null, sawDisconnect: false, message: '已提交核验过的目标镜像，正在读取执行日志并等待服务重连。', started: Date.now() })
    } catch (e) {
      if (e instanceof ApiError && e.status >= 400) setSubmitError(e.message)
      else setMonitor({ phase: 'checking', before, expectedImageID, runId: null, run: null, sawDisconnect: false, message: '提交回执未取得，结果待核实；正在检查存活与目标镜像，请勿重复提交更新。', started: Date.now() })
    } finally { submissionPending.current = false; setSubmitting(false) }
  }

  return (
    <>
      <Drawer open={open} title="账户与关于" onClose={onClose} footer={<button type="button" className="btn btn-secondary" onClick={onLogout} disabled={logoutBusy || submitting || checking || checkBusy} aria-busy={logoutBusy}><Icon name="logout" size={16} />{logoutBusy ? '正在退出…' : '退出登录'}</button>}>
        <div className="account-profile"><span className="account-avatar"><Icon name="user" size={24} /></span><div><span className="eyebrow">当前账号</span><h2>{username}</h2><p className="text-muted small">单管理员 · 当前宿主机 Docker 工作区</p></div></div>
        <button type="button" className="btn btn-secondary" onClick={onPassword}><Icon name="key" size={16} />修改密码</button>
        <DetailSection title="运行信息">
          <dl>
            <DetailRow label="DockerMan 版本">{system?.version || '尚未获取'}</DetailRow>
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
          <p className="text-muted">先检查镜像内容，有更新才确认替换 DockerMan 自身；不会批量更新业务容器或 Compose 项目。</p>
          <button type="button" className="btn btn-primary btn-block" onClick={openUpdate} disabled={(!checking && monitor?.phase !== 'timeout' && system?.self_update?.available !== true) || submitting || checkBusy} aria-busy={checkBusy}><Icon name={checking || checkBusy ? 'loader' : 'refresh'} size={16} className={checking || checkBusy ? 'is-spinning' : ''} />{checking || monitor?.phase === 'timeout' ? '查看更新进度' : checkBusy ? '正在检查…' : '检查更新'}</button>
          {system?.self_update?.available !== true && !checking && <p className="small text-muted">{system?.self_update?.reason || '当前未开放自动更新，请重新读取运行信息。'}</p>}
          {monitor && <div className={`callout ${monitor.phase === 'failed' ? 'callout-danger' : 'callout-info'}`} role="status">{monitor.message}<button type="button" className="link-btn" onClick={() => setUpdateOpen(true)}>查看更新进度</button></div>}
        </section>
      </Drawer>

      <Modal open={updateOpen} title="检查与更新 DockerMan" onClose={closeUpdate} closeDisabled={submitting} footer={monitor ? <>
        <button type="button" className="btn btn-secondary" onClick={closeUpdate}>{checking ? '收起，后台继续检查' : '关闭'}</button>
        {monitor.phase === 'timeout' && <button type="button" className="btn btn-primary" onClick={() => { setMonitor((m) => m && { ...m, phase: 'checking', started: Date.now() }); setAttempt((n) => n + 1) }}><Icon name="refresh" size={16} />继续检查</button>}
        {monitor.phase === 'verified' && <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>重新加载工作区</button>}
      </> : <>
        <button type="button" className="btn btn-secondary" onClick={closeUpdate} disabled={submitting}>取消</button>
        <button type="button" className="btn btn-secondary" disabled={submitting || checkBusy || system?.self_update?.available !== true || (privateImage && (!registryUser.trim() || !registryPassword))} aria-busy={checkBusy} onClick={() => void checkForUpdate(image, privateImage ? registryUser.trim() : '', privateImage ? registryPassword : '')}><Icon name={checkBusy ? 'loader' : 'refresh'} size={16} className={checkBusy ? 'is-spinning' : ''} />{checkBusy ? '正在检查…' : '重新检查更新'}</button>
        <button type="submit" form="self-update-form" className="btn btn-primary" disabled={submitting || checkBusy || !canUpdate} aria-busy={submitting}><Icon name={submitting ? 'loader' : 'download'} size={16} className={submitting ? 'is-spinning' : ''} />{submitting ? '正在提交…' : '确认更新管理器'}</button>
      </>}>
        {monitor ? <div className="update-progress">
          <div className={`callout ${monitor.phase === 'failed' ? 'callout-danger' : monitor.phase === 'timeout' ? 'callout-warn' : 'callout-info'}`} role="status"><Icon name={checking ? 'loader' : monitor.phase === 'verified' ? 'check' : 'alert'} size={20} className={checking ? 'is-spinning' : ''} /><p>{monitor.message}</p></div>
          <dl><DetailRow label="更新前版本">{monitor.before.version}</DetailRow><DetailRow label="当前运行版本">{system?.version || '尚未读取'}</DetailRow><DetailRow label="目标镜像 ID"><Copyable value={monitor.expectedImageID} truncate={18} /></DetailRow><DetailRow label="执行记录">{monitor.runId ? `#${monitor.runId}` : '提交回执未取得'}</DetailRow><DetailRow label="当前检查时长">{Math.max(0, Math.floor((Date.now() - monitor.started) / 1000))} 秒</DetailRow>{monitor.run && <DetailRow label="执行状态"><StatusTag value={monitor.run.status} /></DetailRow>}</dl>
          {monitor.run && <pre className="log-body static-log">{monitor.run.log || '等待后端日志…'}</pre>}
          <p className="small text-muted">短暂断线或执行接手记录不作为更新完成证据。只有服务与 Docker 后端就绪、更新助手已结束，并运行已检查的目标镜像，才确认更新完成。继续检查只发起查询，不重复更新。</p>
        </div> : <form id="self-update-form" onSubmit={(e) => { e.preventDefault(); void submitUpdate() }}>
          <div className="callout callout-warn">检查只读取元数据，<strong>不拉取或重建容器</strong>。确认后才替换 DockerMan 自身，保留现有挂载、配置与持久数据；期间界面会短暂中断。</div>
          <dl className="update-summary"><DetailRow label="当前版本">{system?.version || '尚未获取'}</DetailRow><DetailRow label="更新对象">{system?.self_update?.container_name || 'DockerMan 自身'}</DetailRow></dl>
          <fieldset className="plain-fieldset" disabled={submitting || checkBusy}>
            <Field label="目标 DockerMan 镜像" hint="比较运行中的实际镜像与远端对应架构内容；修改后需重新检查" htmlFor="update-image"><input id="update-image" className="input mono" value={image} onChange={(e) => { setImage(e.target.value); invalidateCheck() }} required /></Field>
            <label className="check-row"><input type="checkbox" checked={privateImage} onChange={(e) => { setPrivateImage(e.target.checked); invalidateCheck(); if (!e.target.checked) clearCredentials() }} />使用一次性私有镜像凭据</label>
            {privateImage && <div className="form-grid">
              <Field label="仓库用户名" htmlFor="registry-user"><input id="registry-user" className="input" value={registryUser} onChange={(e) => { setRegistryUser(e.target.value); invalidateCheck() }} autoComplete="off" required /></Field>
              <Field label="仓库密码 / PAT" htmlFor="registry-password"><input id="registry-password" className="input" type="password" value={registryPassword} onChange={(e) => { setRegistryPassword(e.target.value); invalidateCheck() }} autoComplete="off" required /></Field>
            </div>}
            <p className="small text-muted">凭据仅在本轮检查/更新中使用；提交或关闭即清除，不写入浏览器存储，不发送到第三方镜像源。</p>
          </fieldset>
          {checkBusy && <p className="callout callout-info" role="status">正在检查对应架构的镜像内容，不会启动更新…</p>}
          {checked && <div className={`callout ${checked.result.update_available ? 'callout-info' : 'callout-success'}`} role="status"><p>{checked.result.update_available ? canUpdate ? '检测到不同的镜像内容，可以确认更新。' : '运行身份已变化，请重新读取运行信息并检查更新。' : '检查到的镜像与当前运行镜像一致，无需更新。'}</p><dl><DetailRow label="检查时间">{fmtTime(checked.result.checked_at)}</DetailRow><DetailRow label="当前镜像 ID"><Copyable value={checked.result.current_image_id} truncate={18} /></DetailRow><DetailRow label="远端镜像 ID"><Copyable value={checked.result.remote_image_id} truncate={18} /></DetailRow></dl></div>}
          {submitError && <p className="callout callout-danger" role="alert">{submitError}</p>}
        </form>}
      </Modal>
    </>
  )
}
