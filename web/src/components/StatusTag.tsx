import type { ReactNode } from 'react'

const TONES: Record<string, string> = {
  running: 'success', success: 'success', ok: 'success', up: 'success', healthy: 'success',
  stopped: 'muted', exited: 'muted', canceled: 'muted', interrupted: 'muted', unknown: 'muted',
  paused: 'warning', partial: 'warning', needs_selection: 'warning', dangling: 'warning',
  failure: 'error', error: 'error', failed: 'error', abnormal: 'error', conflict: 'error',
  dead: 'error', removed: 'error', unhealthy: 'error', restarting: 'warning', starting: 'warning', created: 'muted', muted: 'muted',
}

const LABELS: Record<string, string> = {
  running: '运行中', success: '成功', ok: '正常', up: '运行中', stopped: '已停止', paused: '已暂停',
  failure: '失败', canceled: '已取消', interrupted: '已中断', unknown: '未知',
  partial: '部分运行', needs_selection: '需选择文件', error: '错误',
  healthy: '健康', unhealthy: '不健康', exited: '已退出', created: '已创建',
  dead: '异常', restarting: '重启中', removing: '移除中', starting: '启动中',
}

export default function StatusTag({ value, label, children }: {
  value?: string | boolean | null
  label?: string
  children?: ReactNode
}) {
  const key = typeof value === 'boolean' ? (value ? 'success' : 'muted') : String(value ?? '')
  const tone = TONES[key] ?? 'info'
  const text = children ?? label ?? LABELS[key] ?? (key || '—')
  return <span className={`tag tag-${tone}`}>{text}</span>
}
