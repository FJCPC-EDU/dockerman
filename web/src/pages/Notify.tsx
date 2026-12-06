import { useEffect, useMemo, useState } from 'react'
import { api, type NotifyConfig, type NotifyResp, type NotifyResult, type OkResp } from '../api'
import { fmtTime, notify, useLoad } from '../lib'
import DataTable, { type Column } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import { Field, Modal } from '../components/Modal'
import StateBlock, { classifyError } from '../components/StateBlock'

const SIMULATIONS = [
  { kind: 'success', label: '模拟成功' }, { kind: 'business_error', label: '模拟业务错误（errcode）' },
  { kind: 'timeout', label: '模拟超时' }, { kind: 'rate_limit', label: '模拟限流' },
]
const KNOWN_LABELS: Record<string, string> = {
  success: '成功', failure: '失败', error: '失败', task: '定时任务', task_success: '任务成功', task_failure: '任务失败',
  start: '开始', finish: '结束', all: '全部事件', container: '容器事件', image: '镜像事件', volume: '数据卷事件',
  compose: 'Compose 事件', cleanup: '清理事件', system: '系统事件', on_success: '仅成功时发送', on_failure: '仅失败时发送',
  notify_success: '发送成功通知', notify_failure: '发送失败通知',
}
interface Toggle { key: string; enabled: boolean }
interface NotifyForm { enabled: boolean; url: string; instance: string; test_mode: boolean; events: Toggle[]; pref: Toggle[] }
function eventToggles(events: NotifyConfig['events']): Toggle[] {
  return Array.isArray(events) ? events.map((key) => ({ key, enabled: true })) : Object.entries(events ?? {}).map(([key, enabled]) => ({ key, enabled: Boolean(enabled) }))
}
function prefToggles(pref: NotifyConfig['pref']): Toggle[] { return Object.entries(pref ?? {}).map(([key, enabled]) => ({ key, enabled: Boolean(enabled) })) }
function rebuildEvents(original: NotifyConfig['events'], toggles: Toggle[]): NotifyConfig['events'] {
  return Array.isArray(original) ? toggles.filter((t) => t.enabled).map((t) => t.key) : Object.fromEntries(toggles.map((t) => [t.key, t.enabled]))
}
function rebuildPref(toggles: Toggle[]): Record<string, boolean> { return Object.fromEntries(toggles.map((t) => [t.key, t.enabled])) }
function resultKey(r: NotifyResult): string { return JSON.stringify([r.at, r.ok, r.status, r.masked_url, r.detail]) }

export default function Notify() {
  const data = useLoad<NotifyResp>(() => api.get<NotifyResp>('/api/notify'))
  const [form, setForm] = useState<NotifyForm | null>(null)
  const [baseline, setBaseline] = useState<NotifyForm | null>(null)
  const [orig, setOrig] = useState<NotifyConfig | null>(null)
  const [saveBusy, setSaveBusy] = useState(false)
  const [actionBusy, setActionBusy] = useState('')
  const [extraResults, setExtraResults] = useState<NotifyResult[]>([])
  const [detailResult, setDetailResult] = useState<NotifyResult | null>(null)
  const dirty = form !== baseline
  const cfg = data.data?.config
  const sendingBlocked = !!actionBusy || saveBusy || dirty || data.loading || !!data.error || !cfg

  useEffect(() => {
    if (!data.data || data.loading || data.error || dirty || saveBusy) return
    const c = data.data.config
    const next = { enabled: c.enabled, url: '', instance: c.instance ?? '', test_mode: Boolean(c.test_mode), events: eventToggles(c.events), pref: prefToggles(c.pref) }
    setOrig(c); setForm(next); setBaseline(next)
    // 只在取得新配置时初始化，保存后的本地状态变化不回填旧快照。
  }, [data.data])

  async function save() {
    if (!form || !orig || saveBusy || actionBusy || data.loading) return
    const submitted = form
    const body: Record<string, unknown> = { enabled: submitted.enabled, events: rebuildEvents(orig.events, submitted.events), pref: rebuildPref(submitted.pref), instance: submitted.instance, test_mode: submitted.test_mode }
    if (submitted.url.trim() && !submitted.url.includes('****')) body.url = submitted.url.trim()
    setSaveBusy(true)
    try {
      await api.put<OkResp>('/api/notify', body)
      const saved = { ...submitted, url: '' }
      setForm(saved); setBaseline(saved); data.reload()
      notify('通知配置已保存；未填写新地址时保留原有 Webhook', 'success')
    } catch (e) { notify(e instanceof Error ? e.message : '保存失败', 'error') }
    finally { setSaveBusy(false) }
  }
  async function send(path: 'test' | 'simulate', kind?: string) {
    if (sendingBlocked) return
    if (path === 'simulate' && !cfg?.test_mode) { notify('请先保存测试模式，再运行模拟路径', 'warning'); return }
    const key = kind ?? path
    setActionBusy(key)
    try {
      const r = kind ? await api.post<NotifyResult>('/api/notify/simulate', { kind }) : await api.post<NotifyResult>('/api/notify/test')
      setExtraResults((prev) => [r, ...prev].slice(0, 50)); data.reload()
      notify(`发送结果：${r.status || (r.ok ? '成功' : '失败')}${r.detail ? ` · ${r.detail}` : ''}`, r.ok ? 'success' : 'error')
    } catch (e) { notify(e instanceof Error ? e.message : '发送失败', 'error') }
    finally { setActionBusy('') }
  }

  const results = useMemo(() => {
    const persisted = data.data?.results ?? []
    const counts = new Map<string, number>()
    persisted.forEach((r) => { const key = resultKey(r); counts.set(key, (counts.get(key) ?? 0) + 1) })
    // 按数量扣除本地已回显记录，保留同一秒真实发生的多次相同结果。
    const local = extraResults.filter((r) => {
      const key = resultKey(r), n = counts.get(key) ?? 0
      if (!n) return true
      counts.set(key, n - 1); return false
    })
    return [...local, ...persisted].sort((a, b) => b.at - a.at).slice(0, 50)
  }, [extraResults, data.data])
  const resultColumns: Array<Column<NotifyResult>> = [
    { key: 'at', title: '时间', render: (r) => fmtTime(r.at), sortValue: (r) => r.at,  },
    { key: 'ok', title: '结果', render: (r) => <StatusTag value={r.ok} label={r.ok ? '成功' : '失败'} /> },
    { key: 'status', title: '发送状态', render: (r) => <span className="mono">{r.status || '—'}</span>, sortValue: (r) => r.status },
    { key: 'masked_url', title: '目标地址（脱敏）', render: (r) => <Copyable value={r.masked_url || '—'} truncate={30} /> },
    { key: 'detail', title: '详情 / 原原因（脱敏）', render: (r) => <div className="row-actions wrap"><span className={r.ok ? 'text-muted small' : 'text-danger small'}>{r.detail || '—'}</span><button type="button" className="btn btn-secondary btn-xs" onClick={(e) => { e.stopPropagation(); setDetailResult(r) }}>查看完整</button></div> },
  ]

  return (
    <div className="page-body notify-page">
      <div className="page-head"><div><h1>通知设置</h1><p className="text-muted">Webhook 仅展示脱敏地址；留空新地址保留旧值。发送测试使用后端已保存配置。</p></div><div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={data.loading || saveBusy || !!actionBusy} onClick={data.reload}>{data.loading ? '刷新中…' : '刷新状态 / 记录'}</button></div></div>
      {data.error && cfg && <div className="callout callout-danger">刷新失败：{data.error.message}；保留上次状态与编辑内容。</div>}
      <div className="callout callout-info"><strong>结果判定：</strong>HTTP 与业务 errcode 双重判定；HTTP 200 且 errcode 非 0 仍是失败。通知失败不改变 Docker 操作结果，原原因保留在结果记录中。</div>
      {data.loading && !cfg ? <StateBlock kind="loading" /> : data.error && !cfg ? <StateBlock kind={classifyError(data.error) ?? 'error'} message={data.error.message} onRetry={data.reload} /> : cfg && form ? <section className="card-section">
        <h2>配置</h2><div className="row-actions wrap"><StatusTag value={cfg.enabled} label={cfg.enabled ? '已保存：启用通知' : '已保存：停用通知'} /><StatusTag value={cfg.configured} label={cfg.configured ? '已配置 Webhook' : '尚未配置 Webhook'} /><span className="tag tag-info">{cfg.test_mode ? '已保存：测试模式' : '已保存：真实发送模式'}</span></div>
        {dirty && <div className="callout callout-warn">有未保存编辑；刷新只更新后端状态与发送记录，保留当前输入。请先保存再发送测试。</div>}
        <div className="form-grid">
          <Field label="已配置地址（脱敏）" hint="后端只返回脱敏值" htmlFor="notify-masked"><input id="notify-masked" className="input mono" value={cfg.url_masked || (cfg.configured ? '已配置（未返回明文）' : '未配置')} readOnly /></Field>
          <Field label="新 Webhook 地址（留空保留旧值）" hint="官方 HTTPS；留空或含 **** 保留原有密钥" htmlFor="notify-url"><input id="notify-url" className="input mono" disabled={saveBusy} value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://…（留空 = 保留）" type="url" /></Field>
          <Field label="实例名（instance）" htmlFor="notify-instance"><input id="notify-instance" className="input" disabled={saveBusy} value={form.instance} onChange={(e) => setForm({ ...form, instance: e.target.value })} /></Field>
          <div className="form-block"><h4>开关</h4><label className="check-row"><input type="checkbox" disabled={saveBusy} checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} /><span>启用通知</span></label><label className="check-row"><input type="checkbox" disabled={saveBusy} checked={form.test_mode} onChange={(e) => setForm({ ...form, test_mode: e.target.checked })} /><span>测试模式（test_mode）</span></label></div>
          <div className="form-block full-span"><h4>订阅事件与发送偏好</h4><p className="text-muted small">按后端返回键回写；已知键显示中文，不新增额外字段。</p><div className="two-col">
            <div><h5>事件（events）</h5>{form.events.length === 0 ? <StateBlock kind="empty" message="后端未返回事件项" /> : form.events.map((t, i) => <label key={t.key} className="check-row"><input type="checkbox" disabled={saveBusy} checked={t.enabled} onChange={(e) => setForm({ ...form, events: form.events.map((x, n) => n === i ? { ...x, enabled: e.target.checked } : x) })} /><span>{KNOWN_LABELS[t.key] ?? t.key} <code className="mono text-muted small">{t.key}</code></span></label>)}</div>
            <div><h5>成功 / 失败偏好（pref）</h5>{form.pref.length === 0 ? <StateBlock kind="empty" message="后端未返回偏好项" /> : form.pref.map((t, i) => <label key={t.key} className="check-row"><input type="checkbox" disabled={saveBusy} checked={t.enabled} onChange={(e) => setForm({ ...form, pref: form.pref.map((x, n) => n === i ? { ...x, enabled: e.target.checked } : x) })} /><span>{KNOWN_LABELS[t.key] ?? t.key} <code className="mono text-muted small">{t.key}</code></span></label>)}</div>
          </div></div>
        </div><div className="head-actions"><button type="button" className="btn btn-primary btn-sm" disabled={saveBusy || !!actionBusy || data.loading || !dirty} onClick={() => void save()}>{saveBusy ? '保存中…' : '保存配置'}</button></div>
      </section> : <StateBlock kind="empty" />}
      <section className="card-section"><h2>发送测试与模拟路径</h2><div className="op-grid"><button type="button" className="btn btn-secondary btn-sm" disabled={sendingBlocked} onClick={() => void send('test')}>{actionBusy === 'test' ? '发送中…' : '发送测试通知'}</button>{SIMULATIONS.map((s) => <button key={s.kind} type="button" className="btn btn-secondary btn-sm" disabled={sendingBlocked || !cfg?.test_mode} onClick={() => void send('simulate', s.kind)}>{actionBusy === s.kind ? '发送中…' : s.label}</button>)}</div><p className="text-muted small">使用已保存配置，未保存编辑时保持禁用。模拟路径需先保存测试模式，仅验证后端通知判定，不操作 Docker；结果读取真实 API 返回值。</p></section>
      <section className="card-section"><h2>最近发送结果（最多 50 条）</h2><DataTable tableKey="notify-results" columns={resultColumns} rows={results} rowKey={(r) => `${resultKey(r)}-${results.indexOf(r)}`} loading={data.loading && !results.length} error={!results.length ? data.error : null} onRetry={data.reload} emptyText="暂无发送结果" searchText={(r) => `${r.detail} ${r.masked_url} ${r.status} ${r.ok ? '成功' : '失败'}`} searchPlaceholder="搜索结果 / 原原因 / 地址" onRowClick={setDetailResult} /></section>
      <Modal open={detailResult !== null} title="发送结果详情" onClose={() => setDetailResult(null)} wide>{detailResult && <dl>
        <div className="detail-row"><dt>时间</dt><dd>{fmtTime(detailResult.at)}</dd></div><div className="detail-row"><dt>结果</dt><dd><StatusTag value={detailResult.ok} label={detailResult.ok ? '成功' : '失败'} /></dd></div><div className="detail-row"><dt>发送状态</dt><dd className="mono">{detailResult.status || '—'}</dd></div><div className="detail-row"><dt>目标地址（脱敏）</dt><dd><Copyable value={detailResult.masked_url || '—'} truncate={40} /></dd></div><div className="detail-row"><dt>详情 / 原原因（脱敏）</dt><dd><pre className="log-body static-log">{detailResult.detail || '—'}</pre></dd></div>
      </dl>}</Modal>
    </div>
  )
}
