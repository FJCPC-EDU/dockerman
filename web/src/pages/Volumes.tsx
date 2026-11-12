import { useEffect, useState } from 'react'
import {
  api, seg, ApiError, type VolumeDetailResp, type VolumeOpResp,
  type VolumeRow, type VolumesResp,
} from '../api'
import { fmtBytes, fmtTime, jsonText, notify, useLoad } from '../lib'
import DataTable, { type Column, type TableFilter } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import Drawer, { DetailRow, DetailSection } from '../components/Drawer'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import { Field, Modal } from '../components/Modal'
import StateBlock, { classifyError } from '../components/StateBlock'

function parseLabels(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split('\n')) {
    const s = line.trim()
    if (!s) continue
    const i = s.indexOf('=')
    if (i > 0) out[s.slice(0, i).trim()] = s.slice(i + 1).trim()
  }
  return out
}

export default function Volumes() {
  const list = useLoad<VolumesResp>(() => api.get<VolumesResp>('/api/volumes'))
  const [detailName, setDetailName] = useState<string | null>(null)
  const [detail, setDetail] = useState<VolumeDetailResp | null>(null)
  const [detailError, setDetailError] = useState<ApiError | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState({ name: '', driver: 'local', labels: '' })
  const [createBusy, setCreateBusy] = useState(false)

  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [confirmTarget, setConfirmTarget] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [recheck, setRecheck] = useState<VolumeDetailResp | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [forceDelete, setForceDelete] = useState(false)

  useEffect(() => {
    if (detailName === null) { setDetail(null); setDetailError(null); return }
    let alive = true
    setDetailLoading(true)
    api.get<VolumeDetailResp>(`/api/volumes/${seg(detailName)}`)
      .then((d) => { if (alive) { setDetail(d); setDetailError(null); setDetailLoading(false) } })
      .catch((e: unknown) => {
        if (alive) { setDetailError(e instanceof ApiError ? e : new ApiError(0, String(e))); setDetailLoading(false) }
      })
    return () => { alive = false }
  }, [detailName])

  async function create() {
    const name = form.name.trim()
    if (!name) return
    setCreateBusy(true)
    try {
      const r = await api.post<VolumeOpResp>('/api/volumes', {
        name, driver: form.driver.trim() || 'local', labels: parseLabels(form.labels),
      })
      if (!r.ok) { notify(r.error || '创建失败', 'error'); return }
      notify(`数据卷 ${name} 已创建`, 'success')
      setCreateOpen(false)
      setForm({ name: '', driver: 'local', labels: '' })
      list.reload()
    } catch (e) { notify(e instanceof Error ? e.message : '创建失败', 'error') }
    finally { setCreateBusy(false) }
  }

  // 删除前重新检查引用（含停止容器），把最新结果放进确认框
  async function askDelete(v: VolumeRow) {
    setChecking(true)
    setRecheck(null)
    setConfirmTarget(v.name)
    setForceDelete(false)
    try {
      const d = await api.get<VolumeDetailResp>(`/api/volumes/${seg(v.name)}`)
      setRecheck(d)
      const users = d.used_by ?? []
      setConfirm({
        title: `删除数据卷 · ${v.name}`,
        objects: [
          `数据卷名称：${v.name}`,
          `驱动：${v.driver} · 挂载点：${v.mountpoint || '—'}`,
          `删除前重新检查：引用容器 ${users.length} 个${users.length ? `（${users.map((u) => `${u.name}[${u.state}]`).join('、')}）` : ''}`,
        ],
        impact: users.length
          ? '该卷当前仍被容器引用（含停止容器）。删除会被后端拒绝或需强制；即使无引用，卷内数据也会被永久删除。'
          : '删除后卷内全部数据永久丢失，不可恢复；不会自动删除引用它的容器定义。',
        deletesData: true,
        confirmLabel: '删除数据卷',
        extra: '「无容器引用」不等于「数据不再需要」：定时任务、Compose 项目重建、备份或宿主机直接挂载都可能再次用到该卷。',
      })
    } catch (e) {
      notify(e instanceof Error ? e.message : '删除前重新检查引用失败', 'error')
      setConfirmTarget(null)
    } finally { setChecking(false) }
  }

  async function doDelete() {
    if (!confirmTarget) return
    const name = confirmTarget
    setDeleteBusy(true)
    try {
      const q = forceDelete ? '?force=1' : ''
      const r = await api.del<VolumeOpResp>(`/api/volumes/${seg(name)}${q}`)
      if (!r.ok) { notify(r.error || '删除失败', 'error'); return }
      notify(`数据卷 ${name} 已删除`, 'success')
      setConfirm(null); setConfirmTarget(null); setRecheck(null)
      if (detailName === name) setDetailName(null)
      list.reload()
    } catch (e) { notify(e instanceof Error ? e.message : '删除失败', 'error') }
    finally { setDeleteBusy(false) }
  }

  const filters: Array<TableFilter<VolumeRow>> = [
    {
      key: 'ref', label: '引用', options: [{ value: 'used', label: '有容器引用' }, { value: 'free', label: '无引用' }],
      apply: (v, value) => value === 'used' ? v.ref_count > 0 : v.ref_count === 0,
    },
    {
      key: 'size', label: '大小', options: [{ value: 'known', label: '已知' }, { value: 'unknown', label: '未知' }],
      apply: (v, value) => value === 'known' ? !v.size_unknown : v.size_unknown,
    },
  ]

  const columns: Array<Column<VolumeRow>> = [
    { key: 'name', title: '名称', render: (v) => <Copyable value={v.name} truncate={28} />, sortValue: (v) => v.name },
    { key: 'driver', title: '驱动', render: (v) => v.driver || '—' },
    {
      key: 'labels', title: '标签',
      render: (v) => Object.keys(v.labels ?? {}).length
        ? <span className="text-muted small">{Object.entries(v.labels).map(([k, val]) => `${k}=${val}`).join(' · ')}</span>
        : <span className="text-muted">无</span>,
    },
    { key: 'created', title: '创建时间', render: (v) => fmtTime(v.created), sortValue: (v) => v.created },
    {
      key: 'size', title: '大小',
      render: (v) => v.size_unknown ? <span className="text-muted">未知</span> : fmtBytes(v.size),
      sortValue: (v) => v.size_unknown ? -1 : (v.size ?? -1),
    },
    {
      key: 'ref', title: '引用容器',
      render: (v) => (
        <div className="cell-stack">
          <StatusTag value={v.ref_count > 0} label={v.ref_count > 0 ? `${v.ref_count} 个引用` : '无引用'} />
          {v.used_by.length > 0 && <span className="text-muted small">{v.used_by.join('、')}</span>}
        </div>
      ),
    },
    {
      key: 'actions', title: '操作',
      render: (v) => (
        <div className="row-actions wrap" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="btn btn-secondary btn-xs" onClick={() => setDetailName(v.name)}>详情</button>
          <button type="button" className="btn btn-danger btn-xs" disabled={checking} onClick={() => void askDelete(v)}>删除</button>
        </div>
      ),
    },
  ]

  return (
    <div className="page-body">
      <div className="page-head">
        <div>
          <h1>数据卷</h1>
          <p className="text-muted">
            {list.data?.connected ? 'Docker 已连接' : <span className="text-danger">Docker 未连接：{list.data?.error || '—'}</span>}。
            大小无法获取时显示「未知」，不猜测数值。
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={list.reload}>刷新</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { setForm({ name: '', driver: 'local', labels: '' }); setCreateOpen(true) }}>创建数据卷</button>
        </div>
      </div>

      <div className="callout callout-info">
        <strong>数据边界：</strong>这里只列 Docker 管理的 <strong>volume</strong>（含 local 驱动），不含容器的 <strong>bind mount</strong>（直接挂载宿主机目录）。volume 由 Docker 管理生命周期，bind mount 由宿主机路径决定；两者不同。
        <strong>「无容器引用」不等于「数据不再需要」</strong>：停止的容器、待重建的 Compose 项目、备份或外部挂载都可能仍在依赖它。
      </div>

      <section className="card-section">
        <DataTable
          columns={columns}
          rows={list.data?.volumes ?? null}
          rowKey={(v) => v.name}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          searchText={(v) => `${v.name} ${v.driver} ${v.mountpoint} ${Object.entries(v.labels ?? {}).map(([k, val]) => `${k}=${val}`).join(' ')} ${v.used_by.join(' ')}`}
          searchPlaceholder="搜索名称 / 驱动 / 标签 / 容器"
          filters={filters}
          onRowClick={(v) => setDetailName(v.name)}
          emptyText={list.data && !list.data.connected ? 'Docker 未连接' : '暂无数据卷'}
        />
      </section>

      <Drawer open={detailName !== null} title="数据卷详情" onClose={() => setDetailName(null)} wide>
        {detailLoading && !detail ? <StateBlock kind="loading" /> : detailError && !detail ? (
          <StateBlock kind={classifyError(detailError) ?? 'error'} message={detailError.message} />
        ) : detail ? (
          <>
            <DetailSection title="卷信息">
              <pre className="log-body static-log">{jsonText(detail.detail)}</pre>
            </DetailSection>
            <DetailSection title="关联容器（含停止）">
              {detail.used_by.length === 0 ? <StateBlock kind="empty" message="当前无关联容器（含停止容器）" /> : (
                <ul className="timeline-list">
                  {detail.used_by.map((u) => (
                    <li key={u.id}>
                      <Copyable value={u.name} />
                      <span className="mono text-muted">{u.id}</span>
                      <StatusTag value={u.state} />
                    </li>
                  ))}
                </ul>
              )}
            </DetailSection>
            <DetailSection title="名称">
              <dl><DetailRow label="完整名称"><Copyable value={detailName ?? ''} /></DetailRow></dl>
            </DetailSection>
          </>
        ) : <StateBlock kind="empty" />}
      </Drawer>

      <Modal
        open={createOpen}
        title="创建数据卷"
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setCreateOpen(false)}>取消</button>
            <button type="button" className="btn btn-primary" disabled={createBusy || !form.name.trim()} onClick={() => void create()}>
              {createBusy ? '创建中…' : '创建'}
            </button>
          </>
        }
      >
        <div className="form-grid">
          <Field label="名称" hint="Docker volume 名称，留空不会提交" htmlFor="vol-name">
            <input id="vol-name" className="input mono" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="my-data" />
          </Field>
          <Field label="驱动" htmlFor="vol-driver">
            <input id="vol-driver" className="input mono" value={form.driver} onChange={(e) => setForm({ ...form, driver: e.target.value })} />
          </Field>
          <div className="full-span">
            <Field label="标签（每行 key=value）" hint="可选；不会把 bind mount 转换成 volume" htmlFor="vol-labels">
              <textarea id="vol-labels" className="input mono" rows={4} value={form.labels} onChange={(e) => setForm({ ...form, labels: e.target.value })} placeholder={'purpose=backup\nteam=ops'} />
            </Field>
          </div>
        </div>
      </Modal>

      {checking && <div className="callout callout-info">正在删除前重新检查引用（含停止容器）…</div>}
      {recheck && confirm && (
        <div className="callout callout-warn">
          重新检查结果：引用容器 {recheck.used_by.length} 个
          {recheck.used_by.length > 0 && `（${recheck.used_by.map((u) => `${u.name}[${u.state}]`).join('、')}）`}。
          删除默认不强制；勾选下方「强制」才附带 force=1。
          <label className="check-row">
            <input type="checkbox" checked={forceDelete} onChange={(e) => setForceDelete(e.target.checked)} />
            <span>强制删除（force=1，后端仍会重新检查引用）</span>
          </label>
        </div>
      )}

      <ConfirmDialog
        spec={confirm}
        busy={deleteBusy}
        onCancel={() => { setConfirm(null); setConfirmTarget(null); setRecheck(null); setForceDelete(false) }}
        onConfirm={() => void doDelete()}
      />
    </div>
  )
}
