import type { ReactNode } from 'react'
import type { ApiError } from '../api'

export type BlockKind = 'loading' | 'empty' | 'error' | 'unauthorized' | 'forbidden' | 'disconnected'

interface Props {
  kind: BlockKind
  message?: string
  onRetry?: () => void
  children?: ReactNode
}

export function classifyError(e: ApiError | null): BlockKind | null {
  if (!e) return null
  if (e.status === 0) return 'disconnected'
  if (e.status === 401) return 'unauthorized'
  if (e.status === 403) return 'forbidden'
  return 'error'
}

const DEFAULT: Record<BlockKind, { icon: string; title: string; hint: string }> = {
  loading: { icon: '◌', title: '加载中', hint: '正在读取真实数据…' },
  empty: { icon: '▤', title: '暂无数据', hint: '当前没有可展示的记录' },
  error: { icon: '!', title: '加载失败', hint: '请求未成功，可重试' },
  unauthorized: { icon: '🔒', title: '登录状态失效', hint: '请重新登录后继续（401）' },
  forbidden: { icon: '⛔', title: '无权限', hint: '当前账号没有执行此操作的权限（403）' },
  disconnected: { icon: '⚠', title: '连接断开', hint: '无法连接后端服务，请检查 dockerman 是否运行' },
}

export default function StateBlock({ kind, message, onRetry, children }: Props) {
  const d = DEFAULT[kind]
  return (
    <div className={`state-block state-${kind}`} role="status" aria-live="polite">
      <div className="state-icon" aria-hidden="true">{d.icon}</div>
      <div className="state-title">{d.title}</div>
      <div className="state-hint">{message ?? d.hint}</div>
      {children}
      {onRetry && (kind === 'error' || kind === 'disconnected') && (
        <button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>重新加载</button>
      )}
    </div>
  )
}
