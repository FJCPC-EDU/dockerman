import { useEffect, useMemo, useState } from 'react'
import {
  api, type NotifyConfig, type NotifyResp, type NotifyResult, type OkResp,
} from '../api'
import { fmtTime, notify, useLoad } from '../lib'
import DataTable, { type Column } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import { Field, Modal } from '../components/Modal'
import StateBlock from '../components/StateBlock'

const SIMULATIONS = [
  { kind: 'success', label: '模拟成功' },
  { kind: 'business_error', label: '模拟业务错误（errcode）' },
  { kind: 'timeout', label: '模拟超时' },
  { kind: 'rate_limit', label: '模拟限流' },
]

const KNOWN_LABELS: Record<string, string> = {
  success: '成功', failure: '失败', error: '失败',
  task_success: '任务成功', task_failure: '任务失败',
  start: '开始', finish: '结束', all: '全部事件',
  container: '容器事件', image: '镜像事件', volume: '数据卷事件',
  compose: 'Compose 事件', cleanup: '清理事件', system: '系统事件',
  on_success: '仅成功时发送', on_failure: '仅失败时发送',
  notify_success: '发送成功通知', notify_failure: '发送失败通知',
}

function labelOf(key: string): string {
  return KNOWN_LABELS[key] ?? key
}

interface Toggle { key: string; enabled: boolean }

function eventToggles(events: NotifyConfig['events']): Toggle[] {
  if (Array.isArray(events)) return events.map((k) => ({ key: k, enabled: true }))
  return Object.entries(events ?? {}).map(([k, v]) => ({ key: k, enabled: Boolean(v) }))
}

function prefToggles(pref: NotifyConfig['pref']): Toggle[] {
  return Object.entries(pref ?? {}).map(([k, v]) => ({ key: k, enabled: Boolean(v) }))
}

function rebuildEvents(original: NotifyConfig['events'], toggles: Toggle[]): NotifyConfig['events'] {
  if (Array.isArray(original)) return toggles.filter((t) => t.enabled).map((t) => t.key)
  const out: Record<string, boolean> = {}
  for (const t of toggles) out[t.key] = t.enabled
  return out
}

function rebuildPref(toggles: Toggle[]): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const t of toggles) out[t.key] = t.enabled
  return out
}

export default function Notify() {
  const data = useLoad<NotifyResp>(() => api.get<NotifyResp>('/api/notify'))
  const [form, setForm] = useState<{
    enabled: boolean; url: string; instance: string; test_mode: boolean
    events: Toggle[]; pref: Toggle[]
  } | null>(null)
  const [orig, setOrig] = useState<NotifyConfig | null>(null)
  const [saveBusy, setSaveBusy] = useState(false)
  const [actionBusy, setActionBusy] = useState('')
  const [extraResults, setExtraResults] = useState<NotifyResult[]>([])
  const [detailResult, setDetailResult] = useState<NotifyResult | null>(null)

  useEffect(() => {
    if (!data.data) return
    const c = data.data.config
    setOrig(c)
    setForm({
      enabled: c.enabled,
      url: '',
      instance: c.instance ?? '',
      test_mode: Boolean(c.test_mode),
      events: eventToggles(c.events),
      pref: prefToggles(c.pref),
    })
  }, [data.data])

  async function save() {
    if (!form || !orig) return
    setSaveBusy(true)
    try {
      const body: Record<string, unknown> = {
        enabled: form.enabled,
        events: rebuildEvents(orig.events, form.events),
        pref: rebuildPref(form.pref),
        instance: form.instance,
        test_mode: form.test_mode,
      }
      // 留空或含掩码 → 不提交新地址，后端保留旧密钥
      if (form.url.trim() && !form.url.includes('****')) body.url = form.url.trim()
      const r = await api.put<OkResp>('/api/notify', body)
      if (!r.ok) { notify('保存返回未成功', 'warning'); return }
      notify('通知配置已保存（未填写新地址时保留原有 Webhook）', 'success')
      setExtraResults([])
      data.reload()
    } catch (e) { notify(e instanceof Error ? e.message : '保存失败', 'error') }
    finally { setSaveBusy(false) }
  }

  async function send(path: 'test' | 'simulate', kind?: string) {
    const key = kind ?? path
    setActionBusy(key)
    try {
      const r = kind
        ? await api.post<NotifyResult>('/api/notify/simulate', { kind })
        : await api.post<NotifyResult>('/api/notify/test')
      setExtraResults((prev) => [r, ...prev])
      notify(`发送结果：${r.ok ? '成功' : '失败'}（HTTP ${r.status}）${r.detail ? ` · ${r.detail}` : ''}`, r.ok ? 'success' : 'error')
    } catch (e) { notify(e instanceof Error ? e.message : '发送失败', 'error') }
    finally { setActionBusy('') }
  }

  const results = useMemo(
    () => [...extraResults, ...(data.data?.results ?? [])],
    [extraResults, data.data],
  )

  const resultColumns: Array<Column<NotifyResult>> = [
    { key: 'at', title: '时间', render: (r) => fmtTime(r.at), sortValue: (r) => r.at, width: '160px' },
    { key: 'ok', title: '结果', render: (r) => <StatusTag value={r.ok} label={r.ok ? '成功' : '失败'} /> },
    { key: 'status', title: 'HTTP 状态', render: (r) => <span className="mono">{r.status}</span>, sortValue: (r) => r.status },
    { key: 'masked_url', title: '目标地址（脱敏）', render: (r) => <Copyable value={r.masked_url || '—'} truncate={30} /> },
    {
      key: 'detail', title: '详情 / 失败记录（脱敏）',
      render: (r) => (
        <div className="row-actions">
          <span className="text-muted small">{r.detail || '—'}</span>
          <button type="button" className="btn btn-secondary btn-xs" onClick={() => setDetailResult(r)}>查看完整</button>
        </div>
      ),
    },
  ]

  const cfg = data.data?.config

  return (
    <div className="page-body">
      <div className="page-head">
        <div>
          <h1>通知设置</h1>
          <p className="text-muted">Webhook 通知：仅展示脱敏地址；留空新地址即保留旧值。</p>
        </div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={data.reload}>刷新</button>
      </div>

      <div className="callout callout-info">
        <strong>判定与边界：</strong>仅接受<strong>官方 HTTPS</strong> Webhook 地址；发送结果按 <strong>HTTP 状态码 + 业务 errcode 双重判定</strong>（HTTP 200 但 errcode 非 0 仍算失败）。
        通知发送<strong>失败不改变 Docker 操作本身的结果</strong>：容器启停、清理、部署等以各自执行记录为准。
      </div>

      {data.loading && !cfg ? <StateBlock kind="loading" /> : data.error && !cfg ? (
        <StateBlock kind={classifyKind(data.error.status)} message={data.error.message} onRetry={data.reload} />
      ) : cfg && form ? (
        <section className="card-section">
          <h2>配置</h2>
          <div className="form-grid">
            <Field label="已配置地址（脱敏）" hint="后端只返回 url_masked，不返回明文 Webhook" htmlFor="notify-masked">
              <input id="notify-masked" className="input mono" value={cfg.url_masked || (cfg.configured ? '已配置（未返回明文）' : '未配置')} readOnly />
            </Field>
            <Field label="新 Webhook 地址（留空保留旧值）" hint="仅官方 HTTPS；留空或含 **** 时保留原有密钥，不会清空" htmlFor="notify-url">
              <input id="notify-url" className="input mono" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://…（留空 = 不修改）" type="url" />
            </Field>
            <Field label="实例名（instance）" htmlFor="notify-instance">
              <input id="notify-instance" className="input" value={form.instance} onChange={(e) => setForm({ ...form, instance: e.target.value })} placeholder="用于区分 dockerman 实例" />
            </Field>
            <div className="form-block">
              <h4>开关</h4>
              <label className="check-row">
                <input type="checkbox" checked={form.enabled} onChange={(e) => setForm({ ...form, enabled: e.target.checked })} />
                <span>启用通知</span>
              </label>
              <label className="check-row">
                <input type="checkbox" checked={form.test_mode} onChange={(e) => setForm({ ...form, test_mode: e.target.checked })} />
                <span>测试模式（test_mode）</span>
              </label>
            </div>
            <div className="form-block full-span">
              <h4>事件（events）与 成功 / 失败偏好（pref）</h4>
              <p className="text-muted small">按后端返回的结构原样回写，不新增后端未定义的字段；已知键显示中文名，其余显示原始键。</p>
              <div className="two-col">
                <div>
                  <h5>订阅事件</h5>
                  {form.events.length === 0 ? <StateBlock kind="empty" message="后端未返回事件项" /> : form.events.map((t, i) => (
                    <label key={t.key} className="check-row">
                      <input
                        type="checkbox"
                        checked={t.enabled}
                        onChange={(e) => setForm({
                          ...form,
                          events: form.events.map((x, n) => n === i ? { ...x, enabled: e.target.checked } : x),
                        })}
                      />
                      <span>{labelOf(t.key)} <code className="mono text-muted small">{t.key}</code></span>
                    </label>
                  ))}
                </div>
                <div>
                  <h5>成功 / 失败发送偏好</h5>
                  {form.pref.length === 0 ? <StateBlock kind="empty" message="后端未返回偏好项" /> : form.pref.map((t, i) => (
                    <label key={t.key} className="check-row">
                      <input
                        type="checkbox"
                        checked={t.enabled}
                        onChange={(e) => setForm({
                          ...form,
                          pref: form.pref.map((x, n) => n === i ? { ...x, enabled: e.target.checked } : x),
                        })}
                      />
                      <span>{labelOf(t.key)} <code className="mono text-muted small">{t.key}</code></span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <div className="head-actions">
            <button type="button" className="btn btn-primary btn-sm" disabled={saveBusy} onClick={() => void save()}>
              {saveBusy ? '保存中…' : '保存配置'}
            </button>
          </div>
        </section>
      ) : <StateBlock kind="empty" />}

      <section className="card-section">
        <h2>发送测试与模拟路径</h2>
        <div className="op-grid">
          <button type="button" className="btn btn-secondary btn-sm" disabled={!!actionBusy} onClick={() => void send('test')}>
            {actionBusy === 'test' ? '发送中…' : '发送测试通知'}
          </button>
          {SIMULATIONS.map((s) => (
            <button key={s.kind} type="button" className="btn btn-secondary btn-sm" disabled={!!actionBusy} onClick={() => void send('simulate', s.kind)}>
              {actionBusy === s.kind ? '发送中…' : s.label}
            </button>
          ))}
        </div>
        <p className="text-muted small">模拟路径只用于验证通知链路的判定与展示，不对 Docker 做任何操作；每条结果都会加入下方列表。</p>
      </section>

      <section className="card-section">
        <h2>发送结果（脱敏失败记录）</h2>
        <DataTable
          columns={resultColumns}
          rows={data.error ? null : results}
          rowKey={(r) => `${r.at}-${r.status}-${r.masked_url}-${r.detail}-${r.ok}`}
          loading={data.loading}
          error={data.error}
          onRetry={data.reload}
          emptyText="暂无发送结果"
          searchText={(r) => `${r.detail} ${r.masked_url} ${r.status} ${r.ok ? '成功' : '失败'}`}
          searchPlaceholder="搜索结果 / 详情 / 地址"
        />
      </section>

      <Modal open={detailResult !== null} title="发送结果详情" onClose={() => setDetailResult(null)} wide>
        {detailResult && (
          <dl>
            <div className="detail-row"><dt>时间</dt><dd>{fmtTime(detailResult.at)}</dd></div>
            <div className="detail-row"><dt>结果</dt><dd><StatusTag value={detailResult.ok} label={detailResult.ok ? '成功' : '失败'} /></dd></div>
            <div className="detail-row"><dt>HTTP 状态</dt><dd className="mono">{detailResult.status}</dd></div>
            <div className="detail-row"><dt>目标地址（脱敏）</dt><dd><Copyable value={detailResult.masked_url || '—'} truncate={40} /></dd></div>
            <div className="detail-row"><dt>详情（脱敏）</dt><dd><pre className="log-body static-log">{detailResult.detail || '—'}</pre></dd></div>
          </dl>
        )}
      </Modal>
    </div>
  )
}

function classifyKind(status: number): 'error' | 'unauthorized' | 'forbidden' | 'disconnected' {
  if (status === 0) return 'disconnected'
  if (status === 401) return 'unauthorized'
  if (status === 403) return 'forbidden'
  return 'error'
}
