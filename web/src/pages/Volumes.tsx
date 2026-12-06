import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api, qs, seg, ApiError, type VolumeDetailResp, type VolumeOpResp, type VolumeRow, type VolumesResp } from '../api'
import { fmtBytes, fmtTime, jsonText, notify, useLoad } from '../lib'
import DataTable, { type Column, type TableFilter } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import Drawer, { DetailRow, DetailSection } from '../components/Drawer'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import { Field, Modal } from '../components/Modal'
import StateBlock, { classifyError } from '../components/StateBlock'

function parseLabels(text: string): Record<string, string> {
  const out: Record<string, string> = Object.create(null)
  for (const [n, line] of text.split('\n').entries()) {
    const s = line.trim()
    if (!s) continue
    const i = s.indexOf('='), key = s.slice(0, i).trim()
    if (i <= 0 || !key) throw new Error(`标签第 ${n + 1} 行需填写非空 key=value`)
    if (Object.prototype.hasOwnProperty.call(out, key)) throw new Error(`标签第 ${n + 1} 行的键 ${key} 重复`)
    out[key] = s.slice(i + 1).trim()
  }
  return out
}
function references(v: VolumeRow): number { return Math.max(0, v.ref_count ?? 0, (v.used_by ?? []).length) }

export default function Volumes() {
  const list = useLoad<VolumesResp>(() => api.get<VolumesResp>('/api/volumes'))
  const listError = list.error ?? (list.data && (!list.data.connected || list.data.error) ? new ApiError(503, list.data.error || 'Docker 未连接') : null)
  const [detailName, setDetailName] = useState<string | null>(null)
  const [detail, setDetail] = useState<VolumeDetailResp | null>(null)
  const [detailError, setDetailError] = useState<ApiError | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailTick, setDetailTick] = useState(0)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState({ name: '', driver: 'local', labels: '' })
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState('')
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [confirmTarget, setConfirmTarget] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [recheck, setRecheck] = useState<VolumeDetailResp | null>(null)
  const [reviewOpen, setReviewOpen] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [forceDelete, setForceDelete] = useState(false)
  const busy = createBusy || checking || deleteBusy

  useEffect(() => {
    setDetail(null); setDetailError(null)
    if (detailName === null) { setDetailLoading(false); return }
    let alive = true
    setDetailLoading(true)
    api.get<VolumeDetailResp>(`/api/volumes/${seg(detailName)}`)
      .then((d) => { if (alive) { setDetail(d); setDetailLoading(false) } })
      .catch((e: unknown) => { if (alive) { setDetailError(e instanceof ApiError ? e : new ApiError(0, e instanceof Error ? e.message : String(e))); setDetailLoading(false) } })
    return () => { alive = false }
  }, [detailName, detailTick])

  async function create() {
    if (busy || !form.name.trim()) return
    let labels: Record<string, string>
    try { labels = parseLabels(form.labels) }
    catch (e) { setCreateError(e instanceof Error ? e.message : '标签格式错误'); return }
    const name = form.name.trim()
    setCreateBusy(true); setCreateError('')
    try {
      await api.post<VolumeOpResp>('/api/volumes', { name, driver: form.driver.trim() || 'local', labels })
      notify(`数据卷 ${name} 已创建`, 'success'); setCreateOpen(false); setForm({ name: '', driver: 'local', labels: '' }); list.reload(); setDetailTick((t) => t + 1)
    } catch (e) { const message = e instanceof Error ? e.message : '创建失败'; setCreateError(message); notify(message, 'error') }
    finally { setCreateBusy(false) }
  }
  async function askDelete(v: VolumeRow) {
    if (busy || confirmTarget) return
    setChecking(true); setRecheck(null); setConfirmTarget(v.name); setForceDelete(false); setDeleteError('')
    try { const d = await api.get<VolumeDetailResp>(`/api/volumes/${seg(v.name)}`); setRecheck(d); setReviewOpen(true) }
    catch (e) { notify(e instanceof Error ? e.message : '删除前重新检查引用失败', 'error'); setConfirmTarget(null) }
    finally { setChecking(false) }
  }
  function finishReview() {
    if (!recheck || !confirmTarget || busy) return
    const users = recheck.used_by ?? []
    setReviewOpen(false)
    setConfirm({
      title: `删除数据卷 · ${confirmTarget}`,
      objects: [`数据卷名称：${confirmTarget}`, `重新检查引用容器 ${users.length} 个${users.length ? `（${users.map((u) => `${u.name}[${u.state}]`).join('、')}）` : ''}`, `强制参数：${forceDelete ? 'force=1（显式选择）' : '默认非强制'}`],
      impact: '卷内全部数据永久丢失，保留容器定义；后端仍会再次检查引用与 Docker 返回结果，强制参数不保证删除成功。',
      deletesData: true, confirmLabel: forceDelete ? '确认强制删除数据卷' : '确认删除数据卷',
      extra: '「无容器引用」不等于「数据不再需要」；待重建的 Compose 项目、备份或外部挂载可能再次使用该卷。',
    })
  }
  function cancelDelete() { if (!deleteBusy) { setConfirm(null); setReviewOpen(false); setConfirmTarget(null); setRecheck(null); setForceDelete(false); setDeleteError('') } }
  async function doDelete() {
    if (!confirmTarget || deleteBusy) return
    const name = confirmTarget
    setDeleteBusy(true); setDeleteError('')
    try {
      await api.del<VolumeOpResp>(`/api/volumes/${seg(name)}${forceDelete ? '?force=1' : ''}`)
      notify(`数据卷 ${name} 已删除`, 'success'); setConfirm(null); setConfirmTarget(null); setRecheck(null); setForceDelete(false)
      setDetailName((current) => current === name ? null : current); list.reload()
    } catch (e) { const message = e instanceof Error ? e.message : '删除失败'; setDeleteError(message); notify(message, 'error') }
    finally { setDeleteBusy(false) }
  }

  const filters: Array<TableFilter<VolumeRow>> = [
    { key: 'ref', label: '引用', options: [{ value: 'used', label: '有容器引用' }, { value: 'free', label: '无引用' }], apply: (v, value) => value === 'used' ? references(v) > 0 : references(v) === 0 },
    { key: 'size', label: '大小', options: [{ value: 'known', label: '已知' }, { value: 'unknown', label: '未知' }], apply: (v, value) => value === 'known' ? !v.size_unknown && v.size !== null : v.size_unknown || v.size === null },
  ]
  const columns: Array<Column<VolumeRow>> = [
    { key: 'name', title: '名称', render: (v) => <Copyable value={v.name} truncate={28} />, sortValue: (v) => v.name },
    { key: 'driver', title: '驱动', render: (v) => v.driver || '—' },
    { key: 'labels', title: '标签', render: (v) => Object.keys(v.labels ?? {}).length ? <span className="text-muted small">{Object.entries(v.labels ?? {}).map(([k, val]) => `${k}=${val}`).join(' · ')}</span> : <span className="text-muted">无</span> },
    { key: 'created', title: '创建时间', render: (v) => fmtTime(v.created), sortValue: (v) => v.created > 0 ? v.created : null },
    { key: 'size', title: '大小', render: (v) => v.size_unknown ? '未知' : fmtBytes(v.size), sortValue: (v) => v.size_unknown ? null : v.size },
    { key: 'ref', title: '引用容器', render: (v) => <div className="cell-stack"><StatusTag value={references(v) > 0} label={references(v) > 0 ? `${references(v)} 个引用` : '无引用'} />{(v.used_by ?? []).length > 0 && <span className="text-muted small">{(v.used_by ?? []).join('、')}</span>}</div> },
    { key: 'actions', title: '操作', render: (v) => <div className="row-actions wrap" onClick={(e) => e.stopPropagation()}><button type="button" className="btn btn-secondary btn-xs" onClick={() => setDetailName(v.name)}>详情</button><button type="button" className="btn btn-danger btn-xs" disabled={busy || !!confirmTarget} onClick={() => void askDelete(v)}>删除</button></div> },
  ]

  return (
    <div className="page-body volumes-page">
      <div className="page-head"><div><h1>数据卷</h1><p className="text-muted">{list.data?.connected ? 'Docker 已连接' : list.loading && !list.data ? '正在检查 Docker…' : `Docker 未连接：${list.data?.error || list.error?.message || '—'}`}。大小未知时如实显示；引用数核对实际关联容器。</p></div><div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={list.loading} onClick={list.reload}>刷新</button><button type="button" className="btn btn-primary btn-sm" disabled={busy || !!confirmTarget} onClick={() => { setForm({ name: '', driver: 'local', labels: '' }); setCreateError(''); setCreateOpen(true) }}>创建数据卷</button></div></div>
      <div className="callout callout-info"><strong>数据边界：</strong>仅列 Docker 管理的 volume，不含 bind mount（宿主机目录）。<strong>「无容器引用」不等于「数据不再需要」</strong>，删除前重新检查并单独确认。</div>
      {checking && <div className="callout callout-info">正在检查引用（包含停止容器），完成后打开核对窗口…</div>}
      <section className="card-section"><DataTable tableKey="volumes" columns={columns} rows={list.data?.volumes ?? null} rowKey={(v) => v.name} loading={list.loading} error={listError} onRetry={list.reload} searchText={(v) => `${v.name} ${v.driver} ${v.mountpoint} ${Object.entries(v.labels ?? {}).map(([k, val]) => `${k}=${val}`).join(' ')} ${(v.used_by ?? []).join(' ')}`} searchPlaceholder="搜索名称 / 驱动 / 标签 / 容器" filters={filters} onRowClick={(v) => setDetailName(v.name)} emptyText="暂无数据卷" defaultRank={(v) => references(v) > 0 ? 0 : 1} /></section>
      <Drawer open={detailName !== null} title={`数据卷详情 · ${detailName ?? ''}`} onClose={() => setDetailName(null)} wide>
        {detailLoading ? <StateBlock kind="loading" /> : detailError ? <StateBlock kind={classifyError(detailError) ?? 'error'} message={detailError.message} onRetry={() => setDetailTick((t) => t + 1)} /> : detail ? <>
          <dl><DetailRow label="完整名称"><Copyable value={detailName ?? ''} /></DetailRow></dl>
          <div className="two-col"><DetailSection title="卷信息"><pre className="log-body static-log">{jsonText(detail.detail)}</pre></DetailSection><DetailSection title="关联容器（含停止）">{(detail.used_by ?? []).length === 0 ? <StateBlock kind="empty" message="当前无关联容器" /> : <ul className="timeline-list">{(detail.used_by ?? []).map((u) => <li key={u.id}><Link className="link-btn" to={`/containers${qs({ id: u.id })}`}>{u.name} →</Link><Copyable value={u.id} truncate={12} /><StatusTag value={u.state} /></li>)}</ul>}</DetailSection></div>
        </> : <StateBlock kind="empty" />}
      </Drawer>
      <Modal open={createOpen} title="创建数据卷" onClose={() => { if (!createBusy) setCreateOpen(false) }} footer={<><button type="button" className="btn btn-secondary" disabled={createBusy} onClick={() => setCreateOpen(false)}>取消</button><button type="button" className="btn btn-primary" disabled={createBusy || !form.name.trim()} onClick={() => void create()}>{createBusy ? '创建中…' : '创建'}</button></>}>
        {createError && <div className="callout callout-danger">{createError}</div>}
        <div className="form-grid"><Field label="名称" hint="Docker volume 名称，留空不提交" htmlFor="vol-name"><input id="vol-name" className="input mono" disabled={createBusy} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="my-data" /></Field><Field label="驱动" htmlFor="vol-driver"><input id="vol-driver" className="input mono" disabled={createBusy} value={form.driver} onChange={(e) => setForm({ ...form, driver: e.target.value })} /></Field><div className="full-span"><Field label="标签（每行 key=value）" hint="可选；非空行格式错误或重复键会明确提示" htmlFor="vol-labels"><textarea id="vol-labels" className="input mono" disabled={createBusy} rows={4} value={form.labels} onChange={(e) => setForm({ ...form, labels: e.target.value })} placeholder={'purpose=backup\nteam=ops'} /></Field></div></div>
      </Modal>
      <Modal open={reviewOpen} title={`核对数据卷删除 · ${confirmTarget ?? ''}`} onClose={cancelDelete} footer={<><button type="button" className="btn btn-secondary" onClick={cancelDelete}>取消</button><button type="button" className="btn btn-danger" disabled={!recheck} onClick={finishReview}>核对完成，进入删除确认</button></>}>
        <p>名称：<strong>{confirmTarget}</strong>；重新检查引用容器 {(recheck?.used_by ?? []).length} 个（含停止容器）。</p>
        {(recheck?.used_by ?? []).length > 0 && <ul className="timeline-list">{(recheck?.used_by ?? []).map((u) => <li key={u.id}><span>{u.name}</span><StatusTag value={u.state} /></li>)}</ul>}
        <div className="callout callout-danger">卷内数据将永久丢失；无引用也需人工核对数据用途。默认不强制，强制参数不保证 Docker 删除被引用卷。</div>
        <label className="check-row"><input type="checkbox" checked={forceDelete} onChange={(e) => setForceDelete(e.target.checked)} /><span>显式选择强制参数（force=1）；下一步再次确认</span></label>
      </Modal>
      <ConfirmDialog spec={confirm ? { ...confirm, extra: `${confirm.extra || ''}${deleteError ? `\n上次删除失败：${deleteError}` : ''}` } : null} busy={deleteBusy} onCancel={cancelDelete} onConfirm={() => void doDelete()} />
    </div>
  )
}
