import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  api, qs, seg, ApiError, type ImageDeleteResp, type ImageDetailResp, type ImageRow,
  type ImagesResp, type RunIdResp,
} from '../api'
import { fmtBytes, fmtTime, jsonText, notify, useLoad } from '../lib'
import DataTable, { type Column, type TableFilter } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import Drawer, { DetailRow, DetailSection } from '../components/Drawer'
import ConfirmDialog, { type ConfirmSpec } from '../components/ConfirmDialog'
import LogPanel from '../components/LogPanel'
import { Field, Modal } from '../components/Modal'
import StateBlock, { classifyError } from '../components/StateBlock'

export default function Images() {
  const list = useLoad<ImagesResp>(() => api.get<ImagesResp>('/api/images'))
  const listError = list.error ?? (list.data && (!list.data.connected || list.data.error) ? new ApiError(503, list.data.error || 'Docker 未连接') : null)
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detailTick, setDetailTick] = useState(0)
  const [detail, setDetail] = useState<ImageDetailResp | null>(null)
  const [detailError, setDetailError] = useState<ApiError | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [pullOpen, setPullOpen] = useState(false)
  const [pullRef, setPullRef] = useState('')
  const [pullBusy, setPullBusy] = useState(false)
  const [pullError, setPullError] = useState('')
  const [runActive, setRunActive] = useState(false)
  const [runId, setRunId] = useState<number | null>(null)
  const [runTitle, setRunTitle] = useState('拉取日志')
  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [confirmTarget, setConfirmTarget] = useState<ImageRow | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [lastDelete, setLastDelete] = useState<ImageDeleteResp | null>(null)

  useEffect(() => {
    setDetail(null); setDetailError(null)
    if (detailId === null) { setDetailLoading(false); return }
    let alive = true
    setDetailLoading(true)
    api.get<ImageDetailResp>(`/api/images/${seg(detailId)}`)
      .then((d) => { if (alive) { setDetail(d); setDetailLoading(false) } })
      .catch((e: unknown) => { if (alive) { setDetailError(e instanceof ApiError ? e : new ApiError(0, e instanceof Error ? e.message : String(e))); setDetailLoading(false) } })
    return () => { alive = false }
  }, [detailId, detailTick])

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
    setConfirm({
      title: '删除镜像',
      objects: [`镜像 ID：${img.short_id || img.id}`, `仓库标签：${img.repo_tags?.join(', ') || '（无 tag）'}`, `关联容器数：${img.containers}`],
      impact: '默认不强制删除。若仍被容器引用，Docker 会返回原原因；可能已移除部分 tag，请以逐项结果为准。镜像共享层不等于实际释放空间。',
      deletesData: true, confirmLabel: '删除镜像',
      extra: 'untagged 表示移除名称；deleted 表示移除镜像对象。各镜像大小含共享层，实际 Docker 占用以仪表盘为准。',
    })
  }
  async function doDelete() {
    if (!confirmTarget || deleteBusy) return
    const target = confirmTarget
    setDeleteBusy(true)
    try {
      const r = await api.del<ImageDeleteResp>(`/api/images/${seg(target.id)}`)
      setLastDelete(r); setConfirm(null); setConfirmTarget(null); list.reload()
      if (!r.error) setDetailId((id) => id === target.id ? null : id)
      else setDetailTick((t) => t + 1)
      notify(r.error ? `删除返回错误：${r.error}；逐项结果保留在下方` : '删除完成，逐项结果见下方', r.error ? 'error' : 'success')
    } catch (e) { notify(e instanceof Error ? e.message : '删除失败', 'error') }
    finally { setDeleteBusy(false) }
  }

  const filters: Array<TableFilter<ImageRow>> = [
    { key: 'dangling', label: '悬空', options: [{ value: 'yes', label: '悬空' }, { value: 'no', label: '非悬空' }], apply: (i, v) => v === 'yes' ? i.dangling : !i.dangling },
    { key: 'used', label: '被引用', options: [{ value: 'yes', label: '被容器引用' }, { value: 'no', label: '未使用' }], apply: (i, v) => v === 'yes' ? i.used : !i.used },
  ]
  const columns: Array<Column<ImageRow>> = [
    { key: 'repo', title: '仓库 / 标签', render: (i) => i.repo_tags?.length ? <div className="cell-stack">{i.repo_tags.map((t) => <Copyable key={t} value={t} truncate={36} />)}</div> : <span className="tag tag-warning">无 tag</span>, sortValue: (i) => i.repo_tags?.[0] ?? '' },
    { key: 'id', title: '镜像 ID', render: (i) => <Copyable value={i.id} truncate={16} label={i.short_id} /> },
    { key: 'size', title: '大小', render: (i) => fmtBytes(i.size), sortValue: (i) => i.size },
    { key: 'created', title: '创建时间', render: (i) => fmtTime(i.created), sortValue: (i) => i.created },
    { key: 'dangling', title: '悬空', render: (i) => <StatusTag value={i.dangling} label={i.dangling ? '是' : '否'} /> },
    { key: 'used', title: '使用情况', render: (i) => <div className="cell-stack"><StatusTag value={i.used} label={i.used ? '被引用' : '未使用'} /><span className="text-muted small">关联容器 {i.containers}</span></div> },
    { key: 'actions', title: '操作', render: (i) => <div className="row-actions wrap" onClick={(e) => e.stopPropagation()}><button type="button" className="btn btn-secondary btn-xs" onClick={() => setDetailId(i.id)}>详情</button><button type="button" className="btn btn-danger btn-xs" disabled={deleteBusy || runActive} onClick={() => askDelete(i)}>删除</button></div> },
  ]

  return (
    <div className="page-body images-page">
      <div className="page-head">
        <div><h1>镜像</h1><p className="text-muted">{list.loading && !list.data ? '正在读取 Docker…' : list.data?.connected ? 'Docker 已连接' : 'Docker 未连接'}。拉取提交到后台，执行结束后自动刷新。</p></div>
        <div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={list.loading} onClick={list.reload}>刷新</button><button type="button" className="btn btn-primary btn-sm" disabled={pullBusy || runActive || deleteBusy} onClick={() => { setPullRef(''); setPullError(''); setPullOpen(true) }}>{runActive ? '拉取执行中…' : '拉取镜像'}</button></div>
      </div>
      <div className="callout callout-info">镜像 size 含共享层，不代表删除后的实际释放量。untagged 是移除标签，deleted 是移除镜像对象；实际存储占用请查看仪表盘 / 空间清理。</div>
      <section className="card-section"><h2>镜像列表</h2>
        <DataTable columns={columns} rows={list.data?.images ?? null} rowKey={(i) => i.id} loading={list.loading} error={listError} onRetry={list.reload}
          searchText={(i) => `${(i.repo_tags ?? []).join(' ')} ${i.id} ${i.short_id}`} searchPlaceholder="搜索仓库 / 标签 / ID" filters={filters} onRowClick={(i) => setDetailId(i.id)} emptyText="暂无镜像" />
      </section>
      <LogPanel runId={runId} title={runTitle} onDone={(r) => {
        setRunActive(false); list.reload(); setDetailTick((t) => t + 1)
        notify(`镜像拉取结束：${r.status}${r.error ? ` · ${r.error}` : ''}`, r.status === 'success' ? 'success' : 'error')
      }} />
      {lastDelete && <section className="card-section"><h2>最近一次删除结果</h2>
        {lastDelete.error && <div className="callout callout-danger">{lastDelete.error}；可能部分操作已完成，请核对以下明细。</div>}
        {lastDelete.deleted?.length ? <ul className="timeline-list">{lastDelete.deleted.map((d, n) => <li key={n}><span>untagged：<span className="mono">{d.untagged || '—'}</span></span><span>deleted：<span className="mono">{d.deleted || '—'}</span></span></li>)}</ul> : <StateBlock kind="empty" message="后端无逐项删除结果" />}
      </section>}
      <Drawer open={detailId !== null} title="镜像详情" onClose={() => setDetailId(null)} wide>
        {detailLoading ? <StateBlock kind="loading" /> : detailError ? <StateBlock kind={classifyError(detailError) ?? 'error'} message={detailError.message} onRetry={() => setDetailTick((t) => t + 1)} /> : detail ? <>
          <DetailSection title="镜像信息"><pre className="log-body static-log">{jsonText(detail.detail)}</pre></DetailSection>
          <div className="two-col">
            <DetailSection title="关联容器">{detail.containers?.length ? <ul className="timeline-list">{detail.containers.map((c) => <li key={c.id}><Link className="link-btn" to={`/containers${qs({ id: c.id })}`}>{c.name} → 详情</Link><Copyable value={c.id} truncate={16} /></li>)}</ul> : <StateBlock kind="empty" message="无关联容器" />}</DetailSection>
            <DetailSection title="标签">{Object.keys(detail.labels ?? {}).length ? <div className="kv-list">{Object.entries(detail.labels).map(([k, v]) => <div key={k}><code className="mono">{k}</code><span>{v}</span></div>)}</div> : <StateBlock kind="empty" message="无标签" />}</DetailSection>
          </div>
          <DetailSection title="ID"><dl><DetailRow label="完整 ID"><Copyable value={detailId ?? ''} /></DetailRow></dl></DetailSection>
        </> : <StateBlock kind="empty" />}
      </Drawer>
      <Modal open={pullOpen} title="拉取镜像" onClose={() => { if (!pullBusy) setPullOpen(false) }} footer={<>
        <button type="button" className="btn btn-secondary" disabled={pullBusy} onClick={() => setPullOpen(false)}>取消</button><button type="button" className="btn btn-primary" disabled={pullBusy || runActive || !pullRef.trim()} onClick={() => void pull()}>{pullBusy ? '提交中…' : '提交拉取'}</button>
      </>}>
        <div className="callout callout-info">提交后后台继续执行。日志持续跟踪到终态；失败显示 Docker 返回的原原因。</div>
        {pullError && <div className="callout callout-danger">{pullError}</div>}
        <Field label="镜像引用（ref）" hint="例如 nginx:latest、ghcr.io/owner/repo:tag" htmlFor="pull-ref"><input id="pull-ref" className="input mono" disabled={pullBusy} value={pullRef} onChange={(e) => setPullRef(e.target.value)} placeholder="repo:tag" /></Field>
      </Modal>
      <ConfirmDialog spec={confirm} busy={deleteBusy} onCancel={() => { setConfirm(null); setConfirmTarget(null) }} onConfirm={() => void doDelete()} />
    </div>
  )
}
