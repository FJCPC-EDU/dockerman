import { useEffect, useRef, useState } from 'react'
import { shortId } from '../lib'
import { copyText } from './clipboard'
import Icon from './Icon'

export default function Copyable({ value, truncate = 0, label, display }: {
  value: string
  truncate?: number
  label?: string
  display?: string
}) {
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  // 截断只影响显示：完整值始终在 title 与复制按钮里，不再提供一层需要展开的面板。
  const shown = display ?? (truncate > 0 ? shortId(value, truncate) : value)
  async function copy() {
    if (busy) return
    setBusy(true)
    try {
      await copyText(value)
      setCopied(true); setFailed(false)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1400)
    } catch { setFailed(true) }
    finally { setBusy(false) }
  }
  return (
    <span className="copyable">
      <code className="mono" title={value}>{shown || '—'}</code>
      <button type="button" className="link-btn copy-btn" onClick={(e) => { e.stopPropagation(); void copy() }} disabled={busy || !value} aria-label={label ? `${label}：复制完整值` : '复制完整值'} aria-busy={busy}>
        <Icon name={copied ? 'check' : 'copy'} size={13} />{busy ? '复制中' : copied ? '已复制' : '复制'}
      </button>
      {failed && <span className="text-muted small" role="status">复制失败，请手动选择</span>}
    </span>
  )
}