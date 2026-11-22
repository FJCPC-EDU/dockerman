const LABELS: Record<string, string> = {
  running: '运行中',
  exited: '已退出',
  created: '已创建',
  paused: '已暂停',
  restarting: '重启中',
  removing: '移除中',
  dead: '异常',
  stopped: '已停止',
  unknown: '未知',
}

export function containerStateLabel(state?: string | null): string {
  const key = state ?? ''
  return LABELS[key] ?? (key || '未知')
}