import { useMemo, useState } from 'react'
import {
  api, seg, ApiError, type ImageDeleteResp, type ImageRow,
  type ImagesResp, type RunIdResp, type ImageUpdateResult, type ScanSettings, type ImageUpdatesResp as ImageUpdates,
} from '../api'
import { fmtBytes, fmtTime, notify, useInterval, useLoad } from '../lib'
import './enhancements.css'
import DataTable, { type Column, type TableFilter } from '../components/DataTable'
import Copyable from '../components/Copyable'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import LogPanel from '../components/LogPanel'
import { Field, Modal } from '../components/Modal'
import StateBlock from '../components/StateBlock'

export function indexImageUpdates(results: ImageUpdateResult[]) {
  // Engine tags may be familiar names; scanner references use Docker's fully qualified form.
  function canonical(value: string): string {
    if (!value || value.startsWith('sha256:')) return value
    const slash = value.indexOf('/')
    const first = slash < 0 ? '' : value.slice(0, slash)
    const domain = first === 'localhost' || /[.:]/.test(first) || first !== first.toLowerCase()
    let name = domain ? value : `docker.io/${slash < 0 ? 'library/' : ''}${value}`
    name = name.replace(/^([^/]+)\//, (_, host: string) => `${host.toLowerCase()}/`)
    name = name.replace(/^(index\.docker\.io|registry-1\.docker\.io)\//, 'docker.io/')
    if (name.startsWith('docker.io/') && !name.slice(10).includes('/')) name = name.replace('docker.io/', 'docker.io/library/')
    const at = name.indexOf('@')
    if (at >= 0) return name.slice(0, at).replace(/:[^/]*$/, '') + name.slice(at)
    return name.slice(name.lastIndexOf('/') + 1).includes(':') ? name : `${name}:latest`
  }
  const index = new Map<string, ImageUpdateResult>()
  const key = (id: string, ref: string) => `${id}\0${canonical(ref)}`
  for (const result of results) {
    const k = key(result.image_id, result.ref)
    if (!index.has(k)) index.set(k, result)
  }
  return (image: ImageRow, ref: string) => index.get(key(image.id, ref || image.id))
}
export function imageUpdateLabel(result?: ImageUpdateResult): { label: string; tone: string } {
  if (!result) return { label: '未扫描', tone: 'muted' }
  switch (result.status) {
    case 'update': return { label: '可更新', tone: 'warning' }
    case 'current': return result.update_available === false && !result.error ? { label: '已是最新', tone: 'success' } : { label: '检查未知', tone: 'warning' }
    case 'pinned': return { label: '固定 digest', tone: 'info' }
    case 'untagged': return { label: '无 tag，跳过', tone: 'muted' }
    default: return { label: '检查未知', tone: 'warning' }
  }
}

export default function Images() {
  const list = useLoad<ImagesResp>(() => api.get<ImagesResp>('/api/images'))
  const updates = useLoad<ImageUpdates>(() => api.get<ImageUpdates>('/api/images/updates'))
  const findImageUpdate = useMemo(() => indexImageUpdates(updates.data?.results ?? []), [updates.data?.results])
  const [scanBusy, setScanBusy] = useState(false)
  const [scanRunActive, setScanRunActive] = useState(false)
  const [scanRunId, setScanRunId] = useState<number | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [scanSettings, setScanSettings] = useState<ScanSettings>({ enabled: true, interval_minutes: 60 })
  const [settingsBusy, setSettingsBusy] = useState(false)
  const [settingsError, setSettingsError] = useState('')
  const scanRunning = scanBusy || scanRunActive || updates.data?.scanning === true
  useInterval(() => { if (!list.loading && document.visibilityState === 'visible') list.reload() }, 20000)
  useInterval(() => { if (!updates.loading) updates.reload() }, scanRunning ? 2000 : 20000)
  const listError = list.error ?? (list.data && (!list.data.connected || list.data.error) ? new ApiError(503, list.data.error || 'Docker 未连接') : null)
  const [pullOpen, setPullOpen] = useState(false)
  const [pullRef, setPullRef] = useState('')
  const [pullBusy, setPullBusy] = useState(false)
  const [pullError, setPullError] = useState('')
  const [runActive, setRunActive] = useState(false)
  const [runId, setRunId] = useState<number | null>(null)
  const [runTitle, setRunTitle] = useState('拉取日志')
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [confirmTarget, setConfirmTarget] = useState<ImageRow | null>(null)
  const [confirmTag, setConfirmTag] = useState<string | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [lastDelete, setLastDelete] = useState<ImageDeleteResp | null>(null)

  function refreshImages() {
    list.reload()
    updates.reload()
  }

  async function scanUpdates() {
    if (scanRunning) return
    setScanBusy(true)
    try {
      const r = await api.post<RunIdResp>('/api/images/scan')
      if (!Number.isSafeInteger(r.run_id) || r.run_id <= 0) throw new Error('扫描回执异常，请刷新扫描状态后再操作')
      setScanRunId(r.run_id); setScanRunActive(true); updates.reload()
      notify(`已提交更新检查 #${r.run_id}；只检查远端镜像，不自动拉取或部署`, 'info')
    } catch (e) { notify(e instanceof Error ? e.message : '扫描提交失败', 'error'); updates.reload() }
    finally { setScanBusy(false) }
  }
  async function saveScanSettings() {
    if (settingsBusy) return
    if (!Number.isInteger(scanSettings.interval_minutes) || scanSettings.interval_minutes < 1 || scanSettings.interval_minutes > 10080) { setSettingsError('检查周期须为 1–10080 的整数分钟'); return }
    setSettingsBusy(true); setSettingsError('')
    try {
      const r = await api.put<{ settings: ScanSettings }>('/api/images/scan-settings', scanSettings)
      if (typeof r.settings?.enabled !== 'boolean' || !Number.isInteger(r.settings.interval_minutes) || r.settings.interval_minutes < 1 || r.settings.interval_minutes > 10080) throw new Error('设置回执格式异常，请重新读取当前周期')
      setScanSettings(r.settings); setSettingsOpen(false); updates.reload()
      notify(`更新检查已${r.settings.enabled ? `启用，每 ${r.settings.interval_minutes} 分钟运行` : '暂停'}`, 'success')
    } catch (e) { setSettingsError(e instanceof Error ? e.message : '保存周期失败') }
    finally { setSettingsBusy(false) }
  }

  async function pull() {
    const ref = pullRef.trim()
    if (!ref || pullBusy || runActive) return
    setPullBusy(true); setPullError('')
    try {
      const r = await api.post<RunIdResp>('/api/images/pull', { ref })
      setRunTitle(`拉取镜像 · ${ref}`); setRunId(r.run_id); setRunActive(true); setPullOpen(false)
      notify(`已提交拉取，执行 ID ${r.run_id}；完成后自动刷新镜像列表`, 'info')
    } catch (e) { const message = e instanceof Error ? e.message : '拉取提交失败'; setPullError(message); notify(message, 'error') }
    finally { setPullBusy(false) }
  }

  function askDelete(img: ImageRow) {
    if (deleteBusy) return
    setConfirmTarget(img)
    setConfirmTag(null)
    setConfirm({
      title: '删除镜像',
      objects: [`镜像 ID：${img.short_id || img.id}`, `仓库标签：${img.repo_tags?.join(', ') || '（无 tag）'}`, `关联容器数：${img.containers}`],
      impact: '删除整个镜像对象与它的全部标签（含多个镜像源的那种合并行）。仍被容器引用时会直接拒绝并点名容器，请先删除这些容器。镜像共享层不等于实际释放空间。',
      deletesData: true, confirmLabel: '删除镜像',
      extra: 'untagged 表示移除名称；deleted 表示移除镜像对象。各镜像大小含共享层，实际 Docker 占用以仪表盘为准。只想清掉某个失效镜像源，请点该标签旁的「移除」。',
    })
  }
  function askRemoveTag(img: ImageRow, tag: string) {
    if (deleteBusy || runActive) return
    setConfirmTarget(img); setConfirmTag(tag)
    setConfirm({
      title: '移除这个来源的标签',
      objects: [`标签：${tag}`, `镜像 ID：${img.short_id || img.id}`, `其它标签：${(img.repo_tags ?? []).filter((t) => t !== tag).join(', ') || '无'}`],
      impact: '只移除这一个仓库标签，镜像对象与其它标签保留，正在使用它的容器不受影响。',
      deletesData: true, confirmLabel: '移除标签',
      extra: '这是最安全的删除方式：要删除整个镜像对象（全部标签）请用行尾的「删除」。',
    })
  }
  async function doDelete() {
    if (!confirmTarget || deleteBusy) return
    const target = confirmTarget
    const byTag = confirmTag
    setDeleteBusy(true)
    try {
      const query = byTag
        ? `?force=1&expected_image_id=${encodeURIComponent(target.id)}`
        : ''
      const r = await api.del<ImageDeleteResp>(`/api/images/${seg(byTag || target.id)}${query}`)
      setLastDelete(r); setConfirm(null); setConfirmTarget(null); setConfirmTag(null); refreshImages()
      notify(r.error ? `删除返回错误：${r.error}；逐项结果保留在下方` : '删除完成，逐项结果见下方', r.error ? 'error' : 'success')
    } catch (e) { notify(e instanceof Error ? e.message : '删除失败', 'error'); refreshImages() }
    finally { setDeleteBusy(false) }
  }

  const filters: Array<TableFilter<ImageRow>> = [
    { key: 'dangling', label: '悬空', options: [{ value: 'yes', label: '悬空' }, { value: 'no', label: '非悬空' }], apply: (i, v) => v === 'yes' ? i.dangling : !i.dangling },
    { key: 'used', label: '被引用', options: [{ value: 'yes', label: '被容器引用' }, { value: 'no', label: '未使用' }], apply: (i, v) => v === 'yes' ? i.used : !i.used },
  ]
  const columns: Array<Column<ImageRow>> = [
    { key: 'repo', title: '仓库 / 标签', render: (i) => i.repo_tags?.length ? <div className="cell-stack">{i.repo_tags.map((t) => <div className="repo-tag-line" key={t}><Copyable value={t} truncate={36} />{(i.repo_tags?.length ?? 0) > 1 && <button type="button" className="link-btn" disabled={deleteBusy || runActive} onClick={() => askRemoveTag(i, t)}>移除</button>}</div>)}</div> : <span className="cell-stack"><span className="tag tag-muted" title="已没有标签，只剩摘要引用">无标签</span><span className="cell-sub mono text-muted">{(i.id || '').replace(/^sha256:/, '').slice(0, 12)}</span></span>, sortValue: (i) => i.repo_tags?.[0] ?? '' },
    { key: 'id', title: '镜像 ID', lockWidth: true, render: (i) => <span className="mono-id"><Copyable value={i.id} label={i.short_id} display={(i.id || '').replace(/^sha256:/, '').slice(0, 12)} /></span> },
    { key: 'updates', title: '更新状态', render: (i) => <div className="cell-stack">{(i.repo_tags?.length ? i.repo_tags : ['']).map((ref) => {
      const result = findImageUpdate(i, ref)
      const state = imageUpdateLabel(result)
      return <div className="image-update-line" key={ref || i.id}><span className={`tag tag-${state.tone}`} title={result?.error || (result?.checked_at ? `检查于 ${fmtTime(result.checked_at)}` : '尚无此引用与镜像 ID 的检查结果')}>{state.label}</span>{(i.repo_tags?.length ?? 0) > 1 && <span className="mono small">{ref}</span>}{result?.error && <span className="small text-danger cell-sub" title={result.error}>{result.error}</span>}</div>
    })}</div> },
    { key: 'size', title: '大小', render: (i) => <span className="cell-nowrap mono">{fmtBytes(i.size)}</span>, sortValue: (i) => i.size },
    { key: 'created', title: '创建时间', render: (i) => <div className="cell-stack mono"><span className="cell-sub">{fmtTime(i.created).split(' ')[0]}</span><span className="cell-sub text-muted">{fmtTime(i.created).split(' ')[1] ?? ''}</span></div>, sortValue: (i) => i.created },
    { key: 'dangling', title: '悬空', render: (i) => i.dangling ? <span className={`tag tag-${i.used ? 'muted' : 'warning'}`} title={i.used ? '没有标签，但正被容器使用：无法删除，请先删除相关容器' : '没有标签也没有容器使用，可以回收'}>{i.used ? '无标签' : '悬空'}</span> : <span className="text-muted">否</span> },
    { key: 'used', title: '使用', render: (i) => i.container_names?.length ? <span className="cell-nowrap" title={i.container_names.join('、')}>{i.container_names.length} 个容器</span> : <span className="text-muted">未使用</span> },
    { key: 'actions', title: '操作', render: (i) => i.used
      ? <span className="text-muted small" title={`被 ${i.container_names?.join('、')} 使用；请先删除这些容器`}>使用中</span>
      : <div className="row-actions wrap"><button type="button" className="btn btn-danger btn-xs" disabled={deleteBusy || runActive} onClick={() => askDelete(i)}>删除</button></div> },
  ]

  return (
    <div className="page-body images-page">
      <div className="page-head">
        <div><h1>镜像</h1><p className="text-muted">{list.loading && !list.data ? '正在读取 Docker…' : list.data?.connected ? 'Docker 已连接' : 'Docker 未连接'}。拉取提交到后台，执行结束后自动刷新。</p></div>
        <div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={list.loading || updates.loading} onClick={refreshImages}>刷新</button><button type="button" className="btn btn-primary btn-sm" disabled={pullBusy || runActive || deleteBusy} onClick={() => { setPullRef(''); setPullError(''); setPullOpen(true) }}>{runActive ? '拉取执行中…' : '拉取镜像'}</button></div>
      </div>
      <section className="card-section"><div className="page-head"><div><h2>镜像更新检查</h2><p className="text-muted">逐个引用比对本地镜像与远端；固定 digest 与无 tag 单独标记，检查未知不等于无更新。</p></div><div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={updates.loading || !updates.data || settingsBusy} onClick={() => { if (updates.data) { setScanSettings({ ...updates.data.settings }); setSettingsError(''); setSettingsOpen(true) } }}>设置检查周期</button><button type="button" className="btn btn-primary btn-sm" disabled={scanRunning || !list.data?.connected} onClick={() => void scanUpdates()} aria-busy={scanRunning}>{scanRunning ? '检查中…' : '扫描更新'}</button></div></div>
        <dl className="scan-summary"><div><dt>周期</dt><dd>{updates.data ? updates.data.settings.enabled ? `每 ${updates.data.settings.interval_minutes} 分钟` : '已暂停' : '尚未读取'}</dd></div><div><dt>上次完成</dt><dd>{fmtTime(updates.data?.last_scan_at)}</dd></div><div><dt>下次检查</dt><dd>{fmtTime(updates.data?.next_scan_at)}</dd></div><div><dt>状态</dt><dd role="status">{scanRunning ? `正在检查${updates.data?.started_at ? ` · ${fmtTime(updates.data.started_at)}` : ''}` : updates.loading && !updates.data ? '读取中…' : '空闲'}</dd></div></dl>
        {updates.error && <div className="callout callout-warn" role="status">检查状态读取失败：{updates.error.message}；已有结果仅作上次快照。<button type="button" className="link-btn" onClick={updates.reload}>重试</button></div>}
        {updates.data?.error && <div className="callout callout-warn">最近一次检查错误：{updates.data.error}</div>}
      </section>
      <div className="callout callout-info">镜像 size 含共享层，不代表删除后的实际释放量。untagged 是移除标签，deleted 是移除镜像对象；实际存储占用请查看仪表盘 / 空间清理。</div>
      <section className="card-section"><h2>镜像列表</h2>
        <DataTable tableKey="images" columns={columns} rows={list.data?.images ?? null} rowKey={(i) => i.id} loading={list.loading} error={listError} onRetry={list.reload}
          searchText={(i) => `${(i.repo_tags ?? []).join(' ')} ${i.id} ${i.short_id} ${(i.container_names ?? []).join(' ')}`} searchPlaceholder="搜索仓库 / 标签 / ID / 容器" filters={filters} emptyText="暂无镜像" defaultRank={(i) => i.used ? 0 : 1} />
      </section>
      <LogPanel runId={runId} title={runTitle} onDone={(r) => {
        setRunActive(false); refreshImages()
        notify(`镜像拉取结束：${r.status}${r.error ? ` · ${r.error}` : ''}`, r.status === 'success' ? 'success' : 'error')
      }} />
      <LogPanel runId={scanRunId} title="镜像更新检查日志" onDone={(r) => {
        setScanRunActive(false); updates.reload()
        notify(`更新检查结束：${r.status}${r.error ? ` · ${r.error}` : ''}`, r.status === 'success' ? 'success' : 'warning')
      }} />
      {lastDelete && <section className="card-section"><h2>最近一次删除结果</h2>
        {lastDelete.error && <div className="callout callout-danger">{lastDelete.error}；可能部分操作已完成，请核对以下明细。</div>}
        {lastDelete.deleted?.length ? <ul className="timeline-list">{lastDelete.deleted.map((d, n) => <li key={n}><span>untagged：<span className="mono">{d.untagged || '—'}</span></span><span>deleted：<span className="mono">{d.deleted || '—'}</span></span></li>)}</ul> : <StateBlock kind="empty" message="后端无逐项删除结果" />}
      </section>}
      <Modal open={pullOpen} title="拉取镜像" onClose={() => { if (!pullBusy) setPullOpen(false) }} footer={<>
        <button type="button" className="btn btn-secondary" disabled={pullBusy} onClick={() => setPullOpen(false)}>取消</button><button type="button" className="btn btn-primary" disabled={pullBusy || runActive || !pullRef.trim()} onClick={() => void pull()}>{pullBusy ? '提交中…' : '提交拉取'}</button>
      </>}>
        <div className="callout callout-info">提交后后台继续执行。日志持续跟踪到终态；失败显示 Docker 返回的原原因。</div>
        {pullError && <div className="callout callout-danger">{pullError}</div>}
        <Field label="镜像引用（ref）" hint="例如 nginx:latest、ghcr.io/owner/repo:tag" htmlFor="pull-ref"><input id="pull-ref" className="input mono" disabled={pullBusy} value={pullRef} onChange={(e) => setPullRef(e.target.value)} placeholder="repo:tag" /></Field>
      </Modal>
      <Modal open={settingsOpen} title="镜像更新检查周期" onClose={() => { if (!settingsBusy) setSettingsOpen(false) }} closeDisabled={settingsBusy} footer={<><button type="button" className="btn btn-secondary" disabled={settingsBusy} onClick={() => setSettingsOpen(false)}>取消</button><button type="submit" form="image-scan-settings" className="btn btn-primary" disabled={settingsBusy}>{settingsBusy ? '保存中…' : '保存周期'}</button></>}>
        <form id="image-scan-settings" onSubmit={(e) => { e.preventDefault(); void saveScanSettings() }}>
          <label className="check-row"><input type="checkbox" disabled={settingsBusy} checked={scanSettings.enabled} onChange={(e) => setScanSettings({ ...scanSettings, enabled: e.target.checked })} />启用周期检查（仅检查更新）</label>
          <Field label="间隔（分钟）" hint="1–10080 分钟；暂停周期后仍可手动扫描。不会自动更新业务容器。" htmlFor="scan-interval"><input id="scan-interval" className="input" type="number" min={1} max={10080} step={1} required disabled={settingsBusy} value={Number.isFinite(scanSettings.interval_minutes) ? scanSettings.interval_minutes : ''} onChange={(e) => setScanSettings({ ...scanSettings, interval_minutes: e.target.valueAsNumber })} /></Field>
          {settingsError && <div className="callout callout-danger" role="alert">{settingsError}</div>}
        </form>
      </Modal>
      <ConfirmDialog spec={confirm} busy={deleteBusy} onCancel={() => { setConfirm(null); setConfirmTarget(null); setConfirmTag(null) }} onConfirm={() => void doDelete()} />
    </div>
  )
}
