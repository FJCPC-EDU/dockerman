import { useEffect, useState } from 'react'
import {
  api, seg, ApiError, type ImageDeleteResp, type ImageDetailResp, type ImageRow,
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
  const [detailId, setDetailId] = useState<string | null>(null)
  const [detail, setDetail] = useState<ImageDetailResp | null>(null)
  const [detailError, setDetailError] = useState<ApiError | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)

  const [pullOpen, setPullOpen] = useState(false)
  const [pullRef, setPullRef] = useState('')
  const [pullBusy, setPullBusy] = useState(false)
  const [runId, setRunId] = useState<number | null>(null)
  const [runTitle, setRunTitle] = useState('拉取日志')

  const [confirm, setConfirm] = useState<ConfirmSpec | null>(null)
  const [confirmTarget, setConfirmTarget] = useState<ImageRow | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [lastDelete, setLastDelete] = useState<ImageDeleteResp | null>(null)

  useEffect(() => {
    if (detailId === null) { setDetail(null); setDetailError(null); return }
    let alive = true
    setDetailLoading(true)
    api.get<ImageDetailResp>(`/api/images/${seg(detailId)}`)
      .then((d) => { if (alive) { setDetail(d); setDetailError(null); setDetailLoading(false) } })
      .catch((e: unknown) => {
        if (alive) { setDetailError(e instanceof ApiError ? e : new ApiError(0, String(e))); setDetailLoading(false) }
      })
    return () => { alive = false }
  }, [detailId])

  async function pull() {
    const ref = pullRef.trim()
    if (!ref) return
    setPullBusy(true)
    try {
      const r = await api.post<RunIdResp>('/api/images/pull', { ref })
      setRunTitle(`拉取镜像 · ${ref}`)
      setRunId(r.run_id)
      setPullOpen(false)
      notify(`已提交拉取，任务 ID ${r.run_id}，持续查看日志直到完成`, 'info')
    } catch (e) { notify(e instanceof Error ? e.message : '拉取提交失败', 'error') }
    finally { setPullBusy(false) }
  }

  function askDelete(img: ImageRow) {
    setConfirmTarget(img)
    setLastDelete(null)
    const tags = img.repo_tags.length ? img.repo_tags.join(', ') : '（无 tag，悬空镜像）'
    setConfirm({
      title: '删除镜像',
      objects: [
        `镜像对象 ID：${img.short_id || img.id}`,
        `仓库标签（tag）：${tags}`,
        `关联容器数：${img.containers}`,
      ],
      impact: '删除会先移除 tag（untagged），再按需移除镜像对象（deleted）。默认不强制：若镜像仍被容器引用，删除会失败并返回原因。镜像共享层不会因删除单个 tag 而立即释放磁盘。',
      deletesData: true,
      confirmLabel: '删除镜像',
      extra: '区分两个对象：untagged 是去掉名称（tag），deleted 才是移除镜像 ID；两者不可混为一谈。各镜像 size 含共享层，不能简单相加当作实际磁盘占用。',
    })
  }

  async function doDelete() {
    if (!confirmTarget) return
    const target = confirmTarget
    setDeleteBusy(true)
    try {
      // 默认不强制：不带 force 参数
      const r = await api.del<ImageDeleteResp>(`/api/images/${seg(target.id)}`)
      setLastDelete(r)
      if (r.error) notify(`删除结果含错误：${r.error}`, 'warning')
      else notify('删除请求已完成，逐项结果见下方明细', 'success')
      setConfirm(null)
      setConfirmTarget(null)
      list.reload()
      if (detailId === target.id) setDetailId(null)
    } catch (e) { notify(e instanceof Error ? e.message : '删除失败', 'error') }
    finally { setDeleteBusy(false) }
  }

  const filters: Array<TableFilter<ImageRow>> = [
    {
      key: 'dangling', label: '悬空', options: [{ value: 'yes', label: '悬空' }, { value: 'no', label: '非悬空' }],
      apply: (i, v) => v === 'yes' ? i.dangling : !i.dangling,
    },
    {
      key: 'used', label: '被引用', options: [{ value: 'yes', label: '被容器引用' }, { value: 'no', label: '未使用' }],
      apply: (i, v) => v === 'yes' ? i.used : !i.used,
    },
  ]

  const columns: Array<Column<ImageRow>> = [
    {
      key: 'repo', title: '仓库 / 标签',
      render: (i) => i.repo_tags.length
        ? <div className="cell-stack">{i.repo_tags.map((t) => <Copyable key={t} value={t} truncate={36} />)}</div>
        : <span className="tag tag-warning">无 tag（悬空）</span>,
      sortValue: (i) => i.repo_tags[0] ?? '',
    },
    { key: 'id', title: '镜像 ID', render: (i) => <Copyable value={i.id} truncate={16} label={i.short_id} /> },
    { key: 'size', title: '大小', render: (i) => fmtBytes(i.size), sortValue: (i) => i.size },
    { key: 'created', title: '创建时间', render: (i) => fmtTime(i.created), sortValue: (i) => i.created },
    { key: 'dangling', title: '悬空', render: (i) => <StatusTag value={i.dangling} label={i.dangling ? '是' : '否'} /> },
    { key: 'used', title: '使用情况', render: (i) => (
      <div className="cell-stack">
        <StatusTag value={i.used} label={i.used ? '被引用' : '未使用'} />
        <span className="text-muted small">关联容器 {i.containers}</span>
      </div>
    ) },
    {
      key: 'actions', title: '操作',
      render: (i) => (
        <div className="row-actions wrap" onClick={(e) => e.stopPropagation()}>
          <button type="button" className="btn btn-secondary btn-xs" onClick={() => setDetailId(i.id)}>详情</button>
          <button type="button" className="btn btn-danger btn-xs" onClick={() => askDelete(i)}>删除</button>
        </div>
      ),
    },
  ]

  return (
    <div className="page-body">
      <div className="page-head">
        <div>
          <h1>镜像</h1>
          <p className="text-muted">
            {list.data?.connected ? 'Docker 已连接' : <span className="text-danger">Docker 未连接：{list.data?.error || '—'}</span>}。
            拉取通过 POST /api/images/pull 返回 run_id，下方日志面板轮询直到完成。
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={list.reload}>刷新</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => { setPullRef(''); setPullOpen(true) }}>拉取镜像</button>
        </div>
      </div>

      <div className="callout callout-info">
        镜像 <code>size</code> 含共享层，<strong>不能把各镜像大小简单相加</strong>当作实际磁盘占用；实际 Docker 存储占用请以仪表盘与「空间清理」预览为准。删除区分 <strong>tag</strong>（untagged）与 <strong>镜像对象</strong>（deleted）。
      </div>

      <section className="card-section">
        <DataTable
          columns={columns}
          rows={list.data?.images ?? null}
          rowKey={(i) => i.id}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          searchText={(i) => `${i.repo_tags.join(' ')} ${i.id} ${i.short_id}`}
          searchPlaceholder="搜索仓库 / 标签 / ID"
          filters={filters}
          onRowClick={(i) => setDetailId(i.id)}
          emptyText={list.data && !list.data.connected ? 'Docker 未连接' : '暂无镜像'}
        />
      </section>

      {lastDelete && (
        <section className="card-section">
          <h2>最近一次删除结果（逐项）</h2>
          {lastDelete.error && <div className="callout callout-danger">后端返回错误：{lastDelete.error}</div>}
          {lastDelete.deleted.length === 0 ? (
            <StateBlock kind="empty" message="无逐项结果" />
          ) : (
            <ul className="timeline-list">
              {lastDelete.deleted.map((d, n) => (
                <li key={n}>
                  <span>untagged：<span className="mono">{d.untagged || '—'}</span></span>
                  <span>deleted：<span className="mono">{d.deleted || '—'}</span></span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <LogPanel runId={runId} title={runTitle} onDone={() => list.reload()} />

      <Drawer open={detailId !== null} title="镜像详情" onClose={() => setDetailId(null)} wide>
        {detailLoading && !detail ? <StateBlock kind="loading" /> : detailError && !detail ? (
          <StateBlock kind={classifyError(detailError) ?? 'error'} message={detailError.message} />
        ) : detail ? (
          <>
            <DetailSection title="镜像信息">
              <pre className="log-body static-log">{jsonText(detail.detail)}</pre>
            </DetailSection>
            <DetailSection title="关联容器">
              {detail.containers.length === 0 ? <StateBlock kind="empty" message="无关联容器" /> : (
                <ul className="timeline-list">
                  {detail.containers.map((c) => (
                    <li key={c.id}><Copyable value={c.name} /><Copyable value={c.id} truncate={16} /></li>
                  ))}
                </ul>
              )}
            </DetailSection>
            <DetailSection title="标签（labels）">
              {Object.keys(detail.labels ?? {}).length === 0 ? <StateBlock kind="empty" message="无标签" /> : (
                <div className="kv-list">
                  {Object.entries(detail.labels).map(([k, v]) => (
                    <div key={k}><code className="mono">{k}</code><span>{v}</span></div>
                  ))}
                </div>
              )}
            </DetailSection>
            <DetailSection title="ID">
              <dl><DetailRow label="完整 ID"><Copyable value={detailId ?? ''} /></DetailRow></dl>
            </DetailSection>
          </>
        ) : <StateBlock kind="empty" />}
      </Drawer>

      <Modal
        open={pullOpen}
        title="拉取镜像"
        onClose={() => setPullOpen(false)}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setPullOpen(false)}>取消</button>
            <button type="button" className="btn btn-primary" disabled={pullBusy || !pullRef.trim()} onClick={() => void pull()}>
              {pullBusy ? '提交中…' : '提交拉取'}
            </button>
          </>
        }
      >
        <div className="callout callout-info">提交后立即返回 run_id，日志面板会持续轮询 /api/runs/{'{id}'} 直到完成；此处展示后端真实进度，不模拟数据。</div>
        <Field label="镜像引用（ref）" hint="例如 nginx:latest、ghcr.io/owner/repo:tag" htmlFor="pull-ref">
          <input id="pull-ref" className="input mono" value={pullRef} onChange={(e) => setPullRef(e.target.value)} placeholder="repo:tag" />
        </Field>
      </Modal>

      <ConfirmDialog
        spec={confirm}
        busy={deleteBusy}
        onCancel={() => { setConfirm(null); setConfirmTarget(null) }}
        onConfirm={() => void doDelete()}
      />
    </div>
  )
}
