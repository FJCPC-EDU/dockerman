import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import {
  api, qs, seg, ApiError, type CronDescribeResp, type Run, type RunsResp, type RunIdResp,
  type Task, type TaskOptionsResp, type TaskResp, type TasksResp, type ToggleResp, type OkResp,
} from '../api'
import { fmtDuration, fmtTime, notify, useInterval, useLoad } from '../lib'
import LogPanel from '../components/LogPanel'
import DataTable, { type Column } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import { Field, Modal } from '../components/Modal'
import Drawer, { DetailRow, DetailSection } from '../components/Drawer'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import StateBlock, { classifyError } from '../components/StateBlock'

interface FormState {
  name: string; kind: string; target: string; cron: string; tz: string
  enabled: boolean; categories: string[]
}
const EMPTY_FORM: FormState = { name: '', kind: '', target: '', cron: '0 3 * * *', tz: 'Asia/Shanghai', enabled: true, categories: [] }

export default function Tasks() {
  const opts = useLoad<TaskOptionsResp>(() => api.get<TaskOptionsResp>('/api/tasks/options'))
  const list = useLoad<TasksResp>(() => api.get<TasksResp>('/api/tasks'))
  const runs = useLoad<RunsResp>(() => api.get<RunsResp>(`/api/runs${qs({ limit: 50 })}`))
  const [params] = useSearchParams()
  const requestedRun = params.get('run')
  const [editing, setEditing] = useState<Task | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [cron, setCron] = useState<(CronDescribeResp & { expr: string; tz: string }) | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [confirmAction, setConfirmAction] = useState<(() => void) | null>(null)
  const [runDetailId, setRunDetailId] = useState<number | null>(null)
  const [runDetail, setRunDetail] = useState<Run | null>(null)
  const [runDetailError, setRunDetailError] = useState<ApiError | null>(null)
  const [runDetailLoading, setRunDetailLoading] = useState(false)
  const [detailTick, setDetailTick] = useState(0)
  const [runId, setRunId] = useState<number | null>(null)
  const [runTitle, setRunTitle] = useState('手动触发执行日志')
  const [runActive, setRunActive] = useState(false)
  const tzDefault = opts.data?.tz_default || list.data?.tz_default || 'Asia/Shanghai'
  const kinds = opts.data?.kinds ?? []
  const presets = opts.data?.cron_presets ?? []
  const categories = opts.data?.cleanup_categories ?? []
  const selectedKind = kinds.find((k) => k.value === form.kind)
  const cronCurrent = cron?.expr === form.cron.trim() && cron?.tz === form.tz.trim()
  const cronValid = cronCurrent && cron?.valid === true && cron.next !== null && Number.isFinite(cron.next) && cron.next > 0
  const formValid = !!form.name.trim() && !!selectedKind && (!selectedKind.needs_target || !!form.target.trim()) && cronValid && (form.kind !== 'cleanup' || (form.categories.length > 0 && form.categories.every((v) => categories.some((c) => c.value === v))))

  useInterval(() => { if (!runs.loading) runs.reload(); if (!list.loading) list.reload() }, 10000)
  useEffect(() => {
    const id = requestedRun && /^[1-9]\d*$/.test(requestedRun) ? Number(requestedRun) : null
    setRunDetailId(id !== null && Number.isSafeInteger(id) ? id : null)
  }, [requestedRun])
  useEffect(() => {
    setCron(null)
    const expr = form.cron.trim(), tz = form.tz.trim()
    if (!formOpen || !expr || !tz) return
    let alive = true
    const timer = window.setTimeout(async () => {
      try {
        const r = await api.get<CronDescribeResp>(`/api/tasks/cron/describe${qs({ expr, tz })}`)
        if (alive) setCron({ ...r, expr, tz, valid: r.valid && r.next !== null && Number.isFinite(r.next) && r.next > 0, error: r.error || (r.next === null ? '没有有效的下次执行时间，请检查 Cron 与 IANA 时区' : '') })
      } catch (e) { if (alive) setCron({ expr, tz, valid: false, describe: '', next: null, error: e instanceof Error ? e.message : '校验失败' }) }
    }, 350)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [form.cron, form.tz, formOpen])

  function openCreate() {
    if (opts.loading || opts.error || kinds.length === 0 || busy) return
    setEditing(null); setForm({ ...EMPTY_FORM, kind: kinds[0].value, tz: tzDefault, categories: categories.filter((c) => c.default && c.value !== 'volumes').map((c) => c.value) }); setCron(null); setFormOpen(true)
  }
  function openEdit(t: Task) {
    if (busy) return
    const cats = Array.isArray(t.options?.categories) ? t.options.categories.filter((x): x is string => typeof x === 'string') : []
    setEditing(t); setForm({ name: t.name, kind: t.kind, target: t.target, cron: t.cron, tz: t.tz || tzDefault, enabled: t.enabled, categories: cats }); setCron(null); setFormOpen(true)
  }
  function confirmVolumes(action: () => void, purpose: string) {
    setConfirm({ title: '单独确认：任务包含数据卷清理', objects: [purpose, 'volumes（数据卷）'], impact: '该任务执行时会清理数据卷并永久删除数据；无容器引用不等于不再需要。自动任务会按所设计划重复执行。', deletesData: true, confirmLabel: '确认数据卷清理并继续' })
    setConfirmAction(() => action)
  }
  async function save(volumesConfirmed = false) {
    if (busy) return
    if (!formValid) { notify(cronValid ? '请检查任务名称、类型、目标与清理类别' : '请等待当前 Cron / 时区校验通过', 'warning'); return }
    if (form.kind === 'cleanup' && form.categories.includes('volumes') && !volumesConfirmed) { confirmVolumes(() => void save(true), `${form.name.trim()}：${form.cron.trim()}（${form.tz.trim()}）`); return }
    const options: Record<string, unknown> = editing?.kind === form.kind ? { ...editing.options } : {}
    if (form.kind === 'cleanup') options.categories = [...form.categories]
    const body = { name: form.name.trim(), kind: form.kind, target: selectedKind?.needs_target ? form.target.trim() : '', cron: form.cron.trim(), tz: form.tz.trim(), enabled: form.enabled, options }
    setBusy(true)
    try {
      await (editing ? api.put<TaskResp>(`/api/tasks/${seg(editing.id)}`, body) : api.post<TaskResp>('/api/tasks', body))
      notify(editing ? '任务已更新' : '任务已创建', 'success'); setFormOpen(false); list.reload(); runs.reload()
    } catch (e) { notify(e instanceof Error ? e.message : '保存失败', 'error') }
    finally { setBusy(false) }
  }
  async function toggle(t: Task, volumesConfirmed = false) {
    if (busy) return
    if (!t.enabled && t.kind === 'cleanup' && Array.isArray(t.options?.categories) && t.options.categories.includes('volumes') && !volumesConfirmed) { confirmVolumes(() => void toggle(t, true), `启用自动任务：${t.name}`); return }
    setBusy(true)
    try { const r = await api.post<ToggleResp>(`/api/tasks/${seg(t.id)}/toggle`); notify(r.enabled ? '任务已启用' : '任务已停用', 'success'); list.reload() }
    catch (e) { notify(e instanceof Error ? e.message : '操作失败', 'error') }
    finally { setBusy(false) }
  }
  async function runNow(t: Task, volumesConfirmed = false) {
    if (busy || runActive) return
    if (t.kind === 'cleanup' && Array.isArray(t.options?.categories) && t.options.categories.includes('volumes') && !volumesConfirmed) { confirmVolumes(() => void runNow(t, true), `立即执行：${t.name}`); return }
    setBusy(true)
    try {
      const r = await api.post<RunIdResp>(`/api/tasks/${seg(t.id)}/run`)
      setRunId(r.run_id); setRunTitle(`手动触发 · ${t.name}`); setRunActive(true); runs.reload()
      notify(`已触发执行，执行 ID ${r.run_id}；完成后自动刷新任务与记录`, 'info')
    } catch (e) { notify(e instanceof Error ? e.message : '触发失败', 'error') }
    finally { setBusy(false) }
  }
  function askDelete(t: Task) {
    setConfirm({ title: '删除定时任务', objects: [`${t.name}（ID ${t.id}，${t.kind} → ${t.target || '无目标'}）`], impact: '删除后不再按 Cron 自动触发；保留历史执行记录，已在运行的执行不会因此回滚。', deletesData: false, confirmLabel: '删除任务' })
    setConfirmAction(() => () => void doDelete(t))
  }
  async function doDelete(t: Task) {
    if (busy) return
    setBusy(true)
    try { await api.del<OkResp>(`/api/tasks/${seg(t.id)}`); notify('任务已删除', 'success'); list.reload() }
    catch (e) { notify(e instanceof Error ? e.message : '删除失败', 'error') }
    finally { setBusy(false) }
  }

  useEffect(() => {
    setRunDetail(null); setRunDetailError(null)
    if (runDetailId === null) { setRunDetailLoading(false); return }
    let alive = true
    let timer = 0
    setRunDetailLoading(true)
    const poll = async () => {
      try {
        const r = await api.get<Run>(`/api/runs/${seg(runDetailId)}`)
        if (!alive) return
        setRunDetail(r); setRunDetailError(null); setRunDetailLoading(false)
        if (r.status === 'running') timer = window.setTimeout(poll, 1000)
        else { runs.reload(); list.reload() }
      } catch (e) {
        if (alive) { setRunDetailError(e instanceof ApiError ? e : new ApiError(0, e instanceof Error ? e.message : String(e))); setRunDetailLoading(false) }
      }
    }
    void poll()
    return () => { alive = false; window.clearTimeout(timer) }
  }, [runDetailId, detailTick, runs.reload, list.reload])

  const columns: Array<Column<Task>> = [
    { key: 'name', title: '名称', render: (t) => <strong>{t.name}</strong>, sortValue: (t) => t.name },
    { key: 'kind', title: '类型', render: (t) => kinds.find((k) => k.value === t.kind)?.label ?? t.kind, sortValue: (t) => t.kind },
    { key: 'target', title: '目标', render: (t) => t.target ? t.kind === 'compose_update' ? <Link className="link-btn" to={`/compose${qs({ project: t.target })}`} onClick={(e) => e.stopPropagation()}>{t.target} →</Link> : t.kind.startsWith('container_') ? <Link className="link-btn" to={`/containers${qs({ id: t.target })}`} onClick={(e) => e.stopPropagation()}>{t.target} →</Link> : <Copyable value={t.target} /> : '—' },
    { key: 'cron', title: 'Cron（五段）', render: (t) => <code className="mono">{t.cron}</code> },
    { key: 'tz', title: '时区', render: (t) => <span className="mono">{t.tz || tzDefault}</span> },
    { key: 'describe', title: '可读说明', render: (t) => t.describe || '—' },
    { key: 'next', title: '下次执行（任务时区）', render: (t) => t.enabled ? fmtTime(t.next_run, t.tz || tzDefault) : '—（已停用）', sortValue: (t) => t.enabled && (t.next_run ?? 0) > 0 ? t.next_run : null },
    { key: 'enabled', title: '状态', render: (t) => <StatusTag value={t.enabled ? 'running' : 'stopped'} label={t.enabled ? '已启用' : '已停用'} /> },
    { key: 'actions', title: '操作', render: (t) => <div className="row-actions wrap" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={() => openEdit(t)}>编辑</button><button type="button" className="btn btn-secondary btn-xs" disabled={busy} onClick={() => void toggle(t)}>{t.enabled ? '停用' : '启用'}</button>
      <button type="button" className="btn btn-secondary btn-xs" disabled={busy || runActive} onClick={() => void runNow(t)}>立即执行</button><button type="button" className="btn btn-danger btn-xs" disabled={busy} onClick={() => askDelete(t)}>删除</button>
    </div> },
  ]
  const taskRows = list.data?.tasks ?? []
  const taskEnabled = taskRows.filter((t) => t.enabled).length
  const taskNext = taskRows.filter((t) => t.enabled && (t.next_run ?? 0) > 0).map((t) => t.next_run as number).sort((a, b) => a - b)[0]
  const runColumns: Array<Column<Run>> = [
    { key: 'id', title: 'ID', render: (r) => <span className="mono">#{r.id}</span>, sortValue: (r) => r.id },
    { key: 'source', title: '来源', render: (r) => r.source || '—' },
    { key: 'kind', title: '类型 / 目标', render: (r) => `${r.kind || '—'} / ${r.target || '—'}` },
    { key: 'status', title: '状态 / 原原因', render: (r) => <div className="cell-stack"><StatusTag value={r.status} />{r.error && <span className="text-danger small">{r.error}</span>}</div> },
    { key: 'started', title: '开始（浏览器时区）', render: (r) => fmtTime(r.started), sortValue: (r) => r.started },
    { key: 'finished', title: '结束', render: (r) => fmtTime(r.finished) },
    { key: 'duration', title: '耗时', render: (r) => fmtDuration(r.started, r.finished) },
    { key: 'actions', title: '操作', render: (r) => <button type="button" className="btn btn-secondary btn-xs" onClick={(e) => { e.stopPropagation(); setRunDetailId(r.id) }}>详情 / 日志</button> },
  ]

  return (
    <div className="page-body tasks-page">
      <div className="page-head">
        <div><h1>定时任务</h1><p className="text-muted">Cron 五段表达式；默认时区 <strong className="mono">{tzDefault}</strong>。下次执行按每个任务的时区显示，历史记录按浏览器时区；列表每 10 秒刷新。</p></div>
        <div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={list.loading || runs.loading || opts.loading} onClick={() => { list.reload(); runs.reload(); opts.reload() }}>刷新</button><button type="button" className="btn btn-primary btn-sm" disabled={busy || opts.loading || !!opts.error || kinds.length === 0} onClick={openCreate}>新建任务</button></div>
      </div>
      {opts.error && <div className="callout callout-danger">任务选项读取失败：{opts.error.message}<button type="button" className="btn btn-secondary btn-xs" onClick={opts.reload}>重试选项</button></div>}
      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">任务总数</div><div className="stat-value">{taskRows.length}</div><div className="stat-hint">每 10 秒刷新</div></div>
        <div className="stat-card"><div className="stat-label">已启用</div><div className="stat-value">{taskEnabled}</div><div className="stat-hint">{taskRows.length ? `${taskEnabled} / ${taskRows.length} 按计划触发` : '暂无任务'}</div></div>
        <div className="stat-card"><div className="stat-label">最近一次计划</div><div className="stat-value">{taskNext ? fmtTime(taskNext) : '—'}</div><div className="stat-hint">按浏览器时区显示</div></div>
      </div>
      <section className="card-section"><h2>任务列表</h2><DataTable tableKey="tasks" columns={columns} rows={list.data?.tasks ?? null} rowKey={(t) => String(t.id)} loading={list.loading} error={list.error} onRetry={list.reload} searchText={(t) => `${t.name} ${t.kind} ${t.target} ${t.cron} ${t.describe}`} searchPlaceholder="搜索名称 / 类型 / 目标 / Cron" onRowClick={openEdit} /></section>
      <LogPanel runId={runId} title={runTitle} onDone={(r) => { setRunActive(false); list.reload(); runs.reload(); notify(`执行结束：${r.status}${r.error ? ` · ${r.error}` : ''}`, r.status === 'success' ? 'success' : 'error') }} />
      <section className="card-section"><h2>执行记录</h2><p className="text-muted small">列表每 10 秒刷新；打开的运行中记录每秒读取真实状态。任务来源、失败原原因与脱敏日志均来自后端。</p><DataTable tableKey="task-runs" columns={runColumns} rows={runs.data?.runs ?? null} rowKey={(r) => String(r.id)} loading={runs.loading} error={runs.error} onRetry={runs.reload} searchText={(r) => `${r.id} ${r.source} ${r.kind} ${r.target} ${r.status} ${r.error}`} searchPlaceholder="搜索执行记录" defaultSort={{ key: 'started', dir: 'desc' }} pageSize={10} onRowClick={(r) => setRunDetailId(r.id)} /></section>
      <Modal open={formOpen} title={editing ? `编辑任务 #${editing.id}` : '新建定时任务'} onClose={() => { if (!busy) setFormOpen(false) }} wide footer={<>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setFormOpen(false)}>取消</button><button type="button" className="btn btn-primary" disabled={busy || !formValid || opts.loading || !!opts.error} onClick={() => void save()}>{busy ? '保存中…' : '保存任务'}</button>
      </>}>
        <div className="form-grid">
          <Field label="任务名称" htmlFor="tk-name"><input id="tk-name" className="input" disabled={busy} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus /></Field>
          <Field label="任务类型" hint="真实后端支持的类型" htmlFor="tk-kind"><select id="tk-kind" className="input" disabled={busy} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value, target: '', categories: e.target.value === 'cleanup' ? categories.filter((c) => c.default && c.value !== 'volumes').map((c) => c.value) : [] })}>{kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}{!selectedKind && <option value={form.kind}>{form.kind || '选项尚未加载'}</option>}</select></Field>
          <Field label={selectedKind?.target_label || '目标'} hint={selectedKind?.needs_target ? '必填 ID / 名称 / 项目目录 / 镜像引用' : '此类型无需目标'} htmlFor="tk-target"><input id="tk-target" className="input" disabled={busy || !selectedKind?.needs_target} value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} required={!!selectedKind?.needs_target} /></Field>
          <Field label="时区" hint={`IANA 时区，默认 ${tzDefault}`} htmlFor="tk-tz"><input id="tk-tz" className="input" disabled={busy} value={form.tz} onChange={(e) => setForm({ ...form, tz: e.target.value })} /></Field>
          <Field label="常用 Cron 预设" htmlFor="tk-preset"><select id="tk-preset" className="input" value="" disabled={busy} onChange={(e) => { if (e.target.value) setForm({ ...form, cron: e.target.value }) }}><option value="">选择预设，或手动填写五段表达式</option>{presets.map((p) => <option key={p.value} value={p.value}>{p.label} · {p.value}</option>)}</select></Field>
          <Field label="Cron（分 时 日 月 周）" hint="保存前校验当前表达式与时区" htmlFor="tk-cron"><input id="tk-cron" className="input mono" disabled={busy} value={form.cron} onChange={(e) => setForm({ ...form, cron: e.target.value })} required /></Field>
        </div>
        {!cronCurrent ? <div className="callout callout-info">{form.cron.trim() && form.tz.trim() ? '正在校验当前 Cron / 时区，完成前保存保持禁用…' : '请填写 Cron 表达式和 IANA 时区'}</div> : cron && <div className={`callout ${cronValid ? 'callout-info' : 'callout-danger'}`}>{cronValid ? <><div>可读说明：{cron.describe || '—'}</div><div>下次执行（{form.tz.trim()}）：{fmtTime(cron.next, form.tz.trim())}</div></> : <div>校验失败：{cron.error || 'Cron / 时区无效'}</div>}</div>}
        {form.kind === 'cleanup' && <div className="form-block"><h4>清理类别</h4><p className="text-muted small">默认不包含数据卷；保存、启用或立即执行包含 volumes 的任务均需单独确认。</p>{categories.length ? categories.map((c) => <label key={c.value} className="check-row"><input type="checkbox" disabled={busy} checked={form.categories.includes(c.value)} onChange={(e) => setForm({ ...form, categories: e.target.checked ? [...form.categories, c.value] : form.categories.filter((x) => x !== c.value) })} /><span>{c.label}</span>{c.value === 'volumes' && <span className="tag tag-warning">默认不选 · 永久删除数据</span>}</label>) : <StateBlock kind="empty" message="未加载到类别选项" />}</div>}
        <label className="check-row"><input type="checkbox" disabled={busy} checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /><span>启用此任务</span></label>
      </Modal>
      <Drawer open={runDetailId !== null} title={`执行记录 #${runDetailId ?? ''}`} onClose={() => setRunDetailId(null)} wide>
        {runDetailError && <div className="callout callout-danger">读取失败：{runDetailError.message}<button type="button" className="btn btn-secondary btn-xs" onClick={() => setDetailTick((t) => t + 1)}>重试</button>{runDetail && '；以下保留上次读取内容'}</div>}
        {runDetailLoading && !runDetail ? <StateBlock kind="loading" /> : runDetail ? <div className="two-col">
          <DetailSection title="基本信息"><dl><DetailRow label="状态"><StatusTag value={runDetail.status} />{runDetail.status === 'running' && ' · 轮询中…'}</DetailRow><DetailRow label="任务 ID">{runDetail.task_id === null ? '手动 / 非定时任务' : `#${runDetail.task_id}`}</DetailRow><DetailRow label="来源">{runDetail.source || '—'}</DetailRow><DetailRow label="类型 / 目标">{runDetail.kind || '—'} / {runDetail.target || '—'}</DetailRow><DetailRow label="开始">{fmtTime(runDetail.started)}</DetailRow><DetailRow label="结束">{fmtTime(runDetail.finished)}</DetailRow><DetailRow label="耗时">{fmtDuration(runDetail.started, runDetail.finished)}</DetailRow><DetailRow label="错误"><span className="text-danger">{runDetail.error || '—'}</span></DetailRow></dl></DetailSection>
          <DetailSection title="真实脱敏日志"><pre className="log-body static-log">{runDetail.log || '（无日志内容）'}</pre></DetailSection>
        </div> : !runDetailError ? <StateBlock kind="empty" /> : <StateBlock kind={classifyError(runDetailError) ?? 'error'} message={runDetailError.message} />}
      </Drawer>
      <ConfirmDialog spec={confirm} busy={busy} onCancel={() => { setConfirm(null); setConfirmAction(null) }} onConfirm={() => { const action = confirmAction; setConfirm(null); setConfirmAction(null); action?.() }} />
    </div>
  )
}
