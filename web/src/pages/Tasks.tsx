import { useEffect, useState } from 'react'
import {
  api, qs, seg, ApiError, type CategoryOpt, type CronDescribeResp, type CronPreset,
  type Run, type RunsResp, type RunIdResp, type Task, type TaskKindOpt, type TaskOptionsResp,
  type TaskResp, type TasksResp, type ToggleResp, type OkResp,
} from '../api'
import { fmtDuration, fmtTime, notify, useLoad } from '../lib'
import DataTable, { type Column } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import { Field, Modal } from '../components/Modal'
import Drawer, { DetailRow, DetailSection } from '../components/Drawer'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import StateBlock from '../components/StateBlock'

interface FormState {
  name: string; kind: string; target: string; cron: string; tz: string
  enabled: boolean; categories: string[]
}

const EMPTY_FORM: FormState = {
  name: '', kind: '', target: '', cron: '0 3 * * *', tz: 'Asia/Shanghai',
  enabled: true, categories: [],
}

export default function Tasks() {
  const opts = useLoad<TaskOptionsResp>(() => api.get<TaskOptionsResp>('/api/tasks/options'))
  const list = useLoad<TasksResp>(() => api.get<TasksResp>('/api/tasks'))
  const runs = useLoad<RunsResp>(() => api.get<RunsResp>(`/api/runs${qs({ limit: 50 })}`))

  const [editing, setEditing] = useState<Task | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [form, setForm] = useState<FormState>(EMPTY_FORM)
  const [cron, setCron] = useState<CronDescribeResp | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [pendingDelete, setPendingDelete] = useState<Task | null>(null)
  const [runDetailId, setRunDetailId] = useState<number | null>(null)
  const [runDetail, setRunDetail] = useState<Run | null>(null)
  const [runDetailError, setRunDetailError] = useState<ApiError | null>(null)
  const [runDetailLoading, setRunDetailLoading] = useState(false)
  const [runId, setRunId] = useState<number | null>(null)

  const tzDefault = opts.data?.tz_default || list.data?.tz_default || 'Asia/Shanghai'

  useEffect(() => {
    if (!formOpen || !form.cron.trim()) { setCron(null); return }
    let alive = true
    const t = window.setTimeout(async () => {
      try {
        const r = await api.get<CronDescribeResp>(`/api/tasks/cron/describe${qs({ expr: form.cron, tz: form.tz })}`)
        if (alive) setCron(r)
      } catch (e) {
        if (alive) setCron({ valid: false, describe: '', next: null, error: e instanceof Error ? e.message : '校验失败' })
      }
    }, 350)
    return () => { alive = false; window.clearTimeout(t) }
  }, [form.cron, form.tz, formOpen])

  function openCreate() {
    const kinds = opts.data?.kinds ?? []
    const defKind = kinds[0]?.value ?? 'container_restart'
    const cats = (opts.data?.cleanup_categories ?? []).filter((c) => c.default).map((c) => c.value)
    setEditing(null)
    setForm({ ...EMPTY_FORM, kind: defKind, tz: tzDefault, categories: cats })
    setCron(null)
    setFormOpen(true)
  }

  function openEdit(t: Task) {
    const cats = Array.isArray(t.options?.categories)
      ? (t.options.categories as unknown[]).filter((x): x is string => typeof x === 'string')
      : []
    setEditing(t)
    setForm({
      name: t.name, kind: t.kind, target: t.target, cron: t.cron, tz: t.tz || tzDefault,
      enabled: t.enabled, categories: cats,
    })
    setCron(null)
    setFormOpen(true)
  }

  async function save() {
    if (!form.name.trim()) { notify('请填写任务名称', 'warning'); return }
    if (cron && !cron.valid) { notify(`Cron 校验未通过：${cron.error || '表达式无效'}`, 'warning'); return }
    const kindOpt = opts.data?.kinds.find((k) => k.value === form.kind)
    if (kindOpt?.needs_target && !form.target.trim()) { notify('该任务类型需要填写目标', 'warning'); return }
    const options: Record<string, unknown> = {}
    if (form.kind === 'cleanup') options.categories = form.categories
    const body = {
      name: form.name.trim(), kind: form.kind, target: form.target.trim(),
      cron: form.cron.trim(), tz: form.tz, enabled: form.enabled, options,
    }
    setBusy(true)
    try {
      await (editing
        ? api.put<TaskResp>(`/api/tasks/${seg(editing.id)}`, body)
        : api.post<TaskResp>('/api/tasks', body))
      notify(editing ? '任务已更新' : '任务已创建', 'success')
      setFormOpen(false)
      list.reload(); runs.reload()
    } catch (e) { notify(e instanceof Error ? e.message : '保存失败', 'error') }
    finally { setBusy(false) }
  }

  async function toggle(t: Task) {
    try {
      const r = await api.post<ToggleResp>(`/api/tasks/${seg(t.id)}/toggle`)
      notify(r.enabled ? '任务已启用' : '任务已停用', 'success')
      list.reload()
    } catch (e) { notify(e instanceof Error ? e.message : '操作失败', 'error') }
  }

  async function runNow(t: Task) {
    try {
      const r = await api.post<RunIdResp>(`/api/tasks/${seg(t.id)}/run`)
      setRunId(r.run_id)
      notify(`已触发执行，任务 ID ${r.run_id}`, 'info')
      runs.reload()
    } catch (e) { notify(e instanceof Error ? e.message : '触发失败', 'error') }
  }

  function askDelete(t: Task) {
    setPendingDelete(t)
    setConfirm({
      title: '删除定时任务',
      objects: [`${t.name}（ID ${t.id}，${t.kind} → ${t.target || '无目标'}）`],
      impact: '删除后该任务不再按 Cron 自动触发；历史执行记录保留。',
      deletesData: false,
      confirmLabel: '删除任务',
    })
  }

  async function doDelete() {
    if (!pendingDelete) return
    setBusy(true)
    try {
      await api.del<OkResp>(`/api/tasks/${seg(pendingDelete.id)}`)
      notify('任务已删除', 'success')
      setConfirm(null); setPendingDelete(null)
      list.reload()
    } catch (e) { notify(e instanceof Error ? e.message : '删除失败', 'error') }
    finally { setBusy(false) }
  }

  useEffect(() => {
    if (runDetailId === null) { setRunDetail(null); setRunDetailError(null); return }
    let alive = true
    let timer = 0
    const poll = async () => {
      setRunDetailLoading(true)
      try {
        const r = await api.get<Run>(`/api/runs/${seg(runDetailId)}`)
        if (!alive) return
        setRunDetail(r); setRunDetailError(null); setRunDetailLoading(false)
        if (r.status === 'running') timer = window.setTimeout(poll, 1000)
      } catch (e) {
        if (!alive) return
        setRunDetailError(e instanceof ApiError ? e : new ApiError(0, String(e)))
        setRunDetailLoading(false)
      }
    }
    void poll()
    return () => { alive = false; window.clearTimeout(timer) }
  }, [runDetailId])

  const columns: Array<Column<Task>> = [
    { key: 'name', title: '名称', render: (t) => <strong>{t.name}</strong>, sortValue: (t) => t.name },
    { key: 'kind', title: '类型', render: (t) => opts.data?.kinds.find((k) => k.value === t.kind)?.label ?? t.kind, sortValue: (t) => t.kind },
    { key: 'target', title: '目标', render: (t) => t.target ? <Copyable value={t.target} truncate={26} /> : '—' },
    { key: 'cron', title: 'Cron（五段）', render: (t) => <code className="mono">{t.cron}</code> },
    { key: 'tz', title: '时区', render: (t) => <span className="mono">{t.tz || tzDefault}</span> },
    { key: 'describe', title: '可读说明', render: (t) => t.describe || '—' },
    { key: 'next', title: '下次执行', render: (t) => fmtTime(t.next_run), sortValue: (t) => t.next_run ?? 0 },
    { key: 'enabled', title: '状态', render: (t) => <StatusTag value={t.enabled ? 'running' : 'stopped'} label={t.enabled ? '已启用' : '已停用'} /> },
    {
      key: 'actions', title: '操作',
      render: (t) => (
        <div className="row-actions" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="btn btn-secondary btn-xs" onClick={() => openEdit(t)}>编辑</button>
          <button type="button" className="btn btn-secondary btn-xs" onClick={() => void toggle(t)}>{t.enabled ? '停用' : '启用'}</button>
          <button type="button" className="btn btn-secondary btn-xs" onClick={() => void runNow(t)}>立即执行</button>
          <button type="button" className="btn btn-danger btn-xs" onClick={() => askDelete(t)}>删除</button>
        </div>
      ),
    },
  ]

  const runColumns: Array<Column<Run>> = [
    { key: 'id', title: 'ID', render: (r) => <span className="mono">#{r.id}</span>, sortValue: (r) => r.id },
    { key: 'source', title: '来源', render: (r) => r.source || '—' },
    { key: 'kind', title: '类型 / 目标', render: (r) => `${r.kind || '—'} / ${r.target || '—'}` },
    { key: 'status', title: '状态', render: (r) => <StatusTag value={r.status} /> },
    { key: 'started', title: '开始', render: (r) => fmtTime(r.started), sortValue: (r) => r.started },
    { key: 'finished', title: '结束', render: (r) => fmtTime(r.finished) },
    { key: 'duration', title: '耗时', render: (r) => fmtDuration(r.started, r.finished) },
    {
      key: 'actions', title: '',
      render: (r) => <button type="button" className="btn btn-secondary btn-xs" onClick={() => setRunDetailId(r.id)}>详情 / 日志</button>,
    },
  ]

  const kinds: TaskKindOpt[] = opts.data?.kinds ?? []
  const presets: CronPreset[] = opts.data?.cron_presets ?? []
  const categories: CategoryOpt[] = opts.data?.cleanup_categories ?? []
  const selectedKind = kinds.find((k) => k.value === form.kind)

  return (
    <div className="page-body">
      <div className="page-head">
        <div>
          <h1>定时任务</h1>
          <p className="text-muted">按 Cron 五段表达式执行；默认时区 <strong className="mono">{tzDefault}</strong>（Asia/Shanghai），界面所有下次执行时间均按该时区展示。</p>
        </div>
        <div className="head-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { list.reload(); runs.reload() }}>刷新</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={openCreate}>新建任务</button>
        </div>
      </div>

      <section className="card-section">
        <h2>任务列表</h2>
        <DataTable
          columns={columns}
          rows={list.data?.tasks ?? null}
          rowKey={(t) => String(t.id)}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          searchText={(t) => `${t.name} ${t.kind} ${t.target} ${t.cron} ${t.describe}`}
          searchPlaceholder="搜索名称 / 类型 / 目标 / Cron"
          onRowClick={openEdit}
        />
      </section>

      <section className="card-section">
        <h2>执行记录</h2>
        <p className="text-muted small">运行中记录每 1 秒轮询一次详情；日志来自后端真实记录且敏感值已脱敏。</p>
        {runId !== null && (
          <div className="callout callout-info">最近手动触发的执行 ID：<span className="mono">#{runId}</span>，可在下方查看状态与日志。</div>
        )}
        <DataTable
          columns={runColumns}
          rows={runs.data?.runs ?? null}
          rowKey={(r) => String(r.id)}
          loading={runs.loading}
          error={runs.error}
          onRetry={runs.reload}
          searchText={(r) => `${r.id} ${r.source} ${r.kind} ${r.target} ${r.status} ${r.error}`}
          searchPlaceholder="搜索执行记录"
          defaultSort={{ key: 'started', dir: 'desc' }}
          pageSize={10}
        />
      </section>

      <Modal
        open={formOpen}
        title={editing ? `编辑任务 #${editing.id}` : '新建定时任务'}
        onClose={() => setFormOpen(false)}
        wide
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setFormOpen(false)}>取消</button>
            <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy || (cron !== null && !cron.valid)}>
              {busy ? '保存中…' : '保存任务'}
            </button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="任务名称" htmlFor="tk-name">
            <input id="tk-name" className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required autoFocus />
          </Field>
          <Field label="任务类型" hint="类型来自 /api/tasks/options" htmlFor="tk-kind">
            <select id="tk-kind" className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value, categories: e.target.value === 'cleanup' ? (opts.data?.cleanup_categories ?? []).filter((c) => c.default).map((c) => c.value) : [] })}>
              {kinds.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
              {kinds.length === 0 && <option value={form.kind}>加载中…</option>}
            </select>
          </Field>
          <Field label={selectedKind?.target_label || '目标'} hint={selectedKind?.needs_target ? '此类型必填目标' : '此类型可不填目标'} htmlFor="tk-target">
            <input id="tk-target" className="input" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} required={!!selectedKind?.needs_target} />
          </Field>
          <Field label="时区" hint={`默认 ${tzDefault}`} htmlFor="tk-tz">
            <input id="tk-tz" className="input" value={form.tz} onChange={(e) => setForm({ ...form, tz: e.target.value })} />
          </Field>
          <Field label="常用 Cron 预设" htmlFor="tk-preset">
            <select
              id="tk-preset" className="input"
              value=""
              onChange={(e) => { if (e.target.value) setForm({ ...form, cron: e.target.value }) }}
            >
              <option value="">选择预设（或手动填写五段表达式）</option>
              {presets.map((p) => <option key={p.value} value={p.value}>{p.label} · {p.value}</option>)}
            </select>
          </Field>
          <Field label="Cron 表达式（分 时 日 月 周，五段）" hint="保存前由后端 /api/tasks/cron/describe 校验" htmlFor="tk-cron">
            <input id="tk-cron" className="input mono" value={form.cron} onChange={(e) => setForm({ ...form, cron: e.target.value })} required />
          </Field>
        </div>

        {cron && (
          <div className={`callout ${cron.valid ? 'callout-info' : 'callout-danger'}`}>
            {cron.valid ? (
              <>
                <div><strong>可读说明：</strong>{cron.describe || '—'}</div>
                <div><strong>下次执行（{form.tz}）：</strong>{fmtTime(cron.next)}</div>
              </>
            ) : (
              <div><strong>校验失败：</strong>{cron.error || 'Cron 表达式无效'}</div>
            )}
          </div>
        )}

        {form.kind === 'cleanup' && (
          <div className="form-block">
            <h4>清理类别</h4>
            <p className="text-muted small">定时任务中的清理类别默认不含 volumes（数据卷），避免自动删除数据；勾选后按该类别执行。</p>
            {categories.length === 0 ? <StateBlock kind="empty" message="类别选项加载中或暂无" /> : categories.map((c) => (
              <label key={c.value} className="check-row">
                <input
                  type="checkbox"
                  checked={form.categories.includes(c.value)}
                  onChange={(e) => setForm({
                    ...form,
                    categories: e.target.checked
                      ? [...form.categories, c.value]
                      : form.categories.filter((x) => x !== c.value),
                  })}
                />
                <span>{c.label}</span>
                {c.value === 'volumes' && <span className="tag tag-warning">默认不选 · 涉及数据</span>}
              </label>
            ))}
          </div>
        )}

        <label className="check-row">
          <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
          <span>启用此任务</span>
        </label>
      </Modal>

      <Drawer
        open={runDetailId !== null}
        title={runDetail ? `执行记录 #${runDetail.id}` : '执行记录详情'}
        onClose={() => setRunDetailId(null)}
      >
        {runDetailLoading && !runDetail ? <StateBlock kind="loading" /> : runDetailError && !runDetail ? (
          <StateBlock kind={runDetailError.status === 401 ? 'unauthorized' : runDetailError.status === 403 ? 'forbidden' : runDetailError.status === 0 ? 'disconnected' : 'error'} message={runDetailError.message} />
        ) : runDetail ? (
          <>
            <DetailSection title="基本信息">
              <dl>
                <DetailRow label="状态"><StatusTag value={runDetail.status} />{runDetail.status === 'running' && <span className="text-muted small"> 轮询中…</span>}</DetailRow>
                <DetailRow label="任务 ID">{runDetail.task_id === null ? '手动 / 非定时任务' : `#${runDetail.task_id}`}</DetailRow>
                <DetailRow label="来源">{runDetail.source || '—'}</DetailRow>
                <DetailRow label="类型 / 目标">{runDetail.kind || '—'} / {runDetail.target || '—'}</DetailRow>
                <DetailRow label="开始时间">{fmtTime(runDetail.started)}</DetailRow>
                <DetailRow label="结束时间">{fmtTime(runDetail.finished)}</DetailRow>
                <DetailRow label="耗时">{fmtDuration(runDetail.started, runDetail.finished)}</DetailRow>
                <DetailRow label="结果 / 错误"><span className={runDetail.error ? 'text-danger' : ''}>{runDetail.error || (runDetail.status === 'success' ? '成功' : '—')}</span></DetailRow>
              </dl>
            </DetailSection>
            <DetailSection title="脱敏日志">
              <pre className="log-body static-log">{runDetail.log || '（无日志内容）'}</pre>
              <p className="text-muted small">日志由后端脱敏后返回；敏感值不会以明文展示。</p>
            </DetailSection>
          </>
        ) : <StateBlock kind="empty" />}
      </Drawer>

      <ConfirmDialog
        spec={confirm}
        busy={busy}
        onCancel={() => { setConfirm(null); setPendingDelete(null) }}
        onConfirm={() => void doDelete()}
      />
    </div>
  )
}
