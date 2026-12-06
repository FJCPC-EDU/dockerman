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
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  const shown = display ?? (truncate > 0 ? shortId(value, truncate) : value)
  async function copy() {
    if (busy) return
    setBusy(true)
    try {
      await copyText(value)
      setCopied(true); setFailed(false)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1400)
    } catch { setFailed(true); setOpen(true) }
    finally { setBusy(false) }
  }
  return (
    <span className="copyable">
      <code className="mono" title={value}>{shown || '—'}</code>
      <button type="button" className="link-btn copy-btn" onClick={(e) => { e.stopPropagation(); void copy() }} disabled={busy || !value} aria-label={label ? `${label}：复制完整值` : '复制完整值'} aria-busy={busy}>
        <Icon name={copied ? 'check' : 'copy'} size={13} />{busy ? '复制中' : copied ? '已复制' : '复制'}
      </button>
      {truncate > 0 && value.length > truncate && (
        <button type="button" className="link-btn" onClick={(e) => { e.stopPropagation(); setOpen((v) => !v) }} aria-expanded={open}>
          {open ? '收起' : '展开'}
        </button>
      )}
      {open && (
        <span className="copyable-full" onClick={(e) => e.stopPropagation()}>
          {failed && <span className="text-muted small" role="status">浏览器未完成复制，请选中下方完整值手动复制。</span>}
          <code className="mono">{value}</code>
        </span>
      )}
    </span>
  )
}
