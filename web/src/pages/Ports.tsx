import { Link } from 'react-router-dom'
import { api, ApiError, qs, type PortRow, type PortsResp } from '../api'
import { useLoad } from '../lib'
import DataTable, { type Column, type TableFilter } from '../components/DataTable'
import StatusTag from '../components/StatusTag'
import Copyable from '../components/Copyable'
import { accessURL } from './port-links'

const KIND_LABELS: Record<string, string> = {
  published: '已发布（published）',
  exposed: '已声明（exposed）',
  config: '仅配置（config）',
}

export function visiblePortRows(rows: PortRow[]): PortRow[] {
  return rows.filter((r) => !(r.host_ip || '').includes(':'))
}

export function validPort(port: number): number | null {
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : null
}

export function hostPort(r: PortRow): string {
  const port = validPort(r.host_port)
  return port === null ? '—' : `${r.host_ip || '—'}:${port}`
}

export function portMapping(r: PortRow): string {
  return `${hostPort(r)} -> ${validPort(r.container_port) ?? '—'}/${r.protocol || '—'}`
}

export function portAccessURL(r: PortRow): string | null {
  const port = validPort(r.host_port)
  if (port === null || r.state !== 'running' || (r.protocol || '').toLowerCase() !== 'tcp') return null
  return accessURL(port)
}

export default function Ports() {
  const list = useLoad<PortsResp>(() => api.get<PortsResp>('/api/ports'))
  const listError = list.error ?? (list.data && (!list.data.connected || list.data.error) ? new ApiError(503, list.data.error || 'Docker 未连接') : null)

  const filters: Array<TableFilter<PortRow>> = [
    {
      key: 'protocol', label: '协议',
      options: [{ value: 'tcp', label: 'TCP' }, { value: 'udp', label: 'UDP' }],
      apply: (r, v) => (r.protocol || '').toLowerCase() === v,
    },
    {
      key: 'kind', label: '类型',
      options: [
        { value: 'published', label: 'published 已发布' },
        { value: 'exposed', label: 'exposed 已声明' },
        { value: 'config', label: 'config 仅配置' },
      ],
      apply: (r, v) => r.kind === v,
    },
    {
      key: 'state', label: '容器状态',
      options: [{ value: 'running', label: '运行中' }, { value: 'stopped', label: '未运行' }],
      apply: (r, v) => v === 'running' ? r.state === 'running' : r.state !== 'running',
    },
    {
      key: 'conflict', label: '冲突',
      options: [{ value: 'yes', label: '有潜在冲突' }, { value: 'no', label: '无提示' }],
      apply: (r, v) => v === 'yes' ? r.conflict : !r.conflict,
    },
  ]

  const columns: Array<Column<PortRow>> = [
    {
      key: 'container', title: '容器',
      render: (r) => <><Link className="link-btn" to={`/containers${qs({ id: r.container_id })}`}>{r.container_name}</Link><div className="cell-sub"><Copyable value={r.container_id} truncate={12} /></div></>,
      sortValue: (r) => r.container_name,
    },
    {
      key: 'host', title: '宿主机 IP / 端口',
      render: (r) => (
        <div className="cell-stack">
          {portAccessURL(r) ? <a className="mono port-link" href={portAccessURL(r) ?? undefined} target="_blank" rel="noreferrer">{hostPort(r)}</a> : <span className="mono">{hostPort(r)}</span>}
          <span className="text-muted small">{r.state === 'running' ? '容器运行中' : '容器未运行，不标为监听'}</span>
        </div>
      ),
      sortValue: (r) => validPort(r.host_port) ?? Number.NaN,
    },
    { key: 'container_port', title: '容器端口', render: (r) => <span className="mono">{validPort(r.container_port) ?? '—'}</span>, sortValue: (r) => validPort(r.container_port) ?? Number.NaN },
    { key: 'protocol', title: '协议', render: (r) => <span className="mono">{(r.protocol || '—').toUpperCase()}</span> },
    {
      key: 'project', title: 'Compose 项目 / 服务',
      render: (r) => r.project ? <Link className="link-btn" to={`/compose${qs({ project: r.project })}`}>{r.project}{r.service ? ` / ${r.service}` : ''}</Link> : <span className="text-muted">—</span>,
    },
    { key: 'state', title: '状态', render: (r) => <StatusTag value={r.state} /> },
    {
      key: 'kind', title: '类型',
      render: (r) => <span className="tag tag-info">{KIND_LABELS[r.kind] || r.kind || '—'}</span>,
    },
    {
      key: 'conflict', title: '潜在冲突',
      render: (r) => r.conflict
        ? <div className="cell-stack"><span className="tag tag-danger">潜在冲突</span><span className="text-danger small">{r.conflict_with || '后端未给出冲突对象'}</span></div>
        : <span className="text-muted">无提示</span>,
    },
    {
      key: 'actions', title: '操作',
      render: (r) => (
        <div className="row-actions">
          <Copyable value={portMapping(r)} label="复制映射" />
        </div>
      ),
    },
  ]

  return (
    <div className="page-body ports-page">
      <div className="page-head">
        <div>
          <h1>端口</h1>
          <p className="text-muted">
            {list.data?.connected ? 'Docker 已连接' : list.loading && !list.data ? '正在检查 Docker…' : <span className="text-danger">Docker / 数据读取异常：{list.data?.error || list.error?.message || 'Docker 未连接'}</span>}。
            {list.data?.note || '仅 Docker 容器端口视图，不覆盖宿主机所有进程'}
          </p>
        </div>
        <div className="head-actions"><button type="button" className="btn btn-secondary btn-sm" disabled={list.loading} onClick={list.reload}>{list.loading ? '读取中…' : '刷新'}</button></div>
      </div>

      <div className="two-col"><div className="callout callout-warn">
        <strong>数据边界：</strong>本页<strong>仅 Docker 容器端口视图</strong>，不覆盖宿主机上所有进程（例如 systemd、nginx、其他非 Docker 服务监听的端口）。
        冲突字段只是后端基于已知信息的<strong>提示，不保证准确</strong>，也不代表实际已发生端口占用。
      </div>
      <div className="callout callout-info">
        <strong>状态语义：</strong>停止的容器其端口行 kind 为 <code>config</code>、host_port 可能为 0，<strong>不标为宿主机正在监听</strong>；
        <code>published</code> 表示已发布映射，<code>exposed</code> 仅声明容器端口。
        使用 <strong>host 网络模式</strong>的容器没有 NAT 端口映射，本页可能不完整或不可比。
        端口修改需<strong>编辑 Compose 配置并重新部署</strong>，本页仅提供配置归属跳转。
      </div></div>

      <section className="card-section">
        <DataTable
          tableKey="ports"
          columns={columns}
          rows={list.data?.port_rows ? visiblePortRows(list.data.port_rows) : null}
          rowKey={(r) => `${r.container_id}-${r.host_ip}-${r.host_port}-${r.container_port}-${r.protocol}-${r.kind}`}
          loading={list.loading}
          error={listError}
          onRetry={list.reload}
          searchText={(r) => `${r.host_ip} ${r.host_port} ${r.container_port} ${r.protocol} ${r.container_name} ${r.container_id} ${r.project} ${r.service} ${r.state} ${r.kind} ${r.conflict_with}`}
          searchPlaceholder="搜索 IP / 端口 / 容器 / 项目 / 协议"
          filters={filters}
          emptyText={list.data && !list.data.connected ? 'Docker 未连接' : '暂无端口记录'}
          defaultRank={(r) => r.state === 'running' ? 0 : 1}
        />
      </section>
    </div>
  )
}
