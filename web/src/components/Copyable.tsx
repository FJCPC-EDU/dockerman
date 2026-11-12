import { useState } from 'react'
import { shortId } from '../lib'

export default function Copyable({ value, truncate = 0, label }: {
  value: string
  truncate?: number
  label?: string
}) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  const display = truncate > 0 ? shortId(value, truncate) : value
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1400)
    } catch {
      setOpen(true)
    }
  }
  return (
    <span className="copyable">
      <code className="mono" title={value}>{display || '—'}</code>
      <button type="button" className="link-btn" onClick={copy} aria-label="复制完整值">{copied ? '已复制' : '复制'}</button>
      {truncate > 0 && value.length > truncate && (
        <button type="button" className="link-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          {open ? '收起' : '查看完整值'}
        </button>
      )}
      {open && (
        <span className="copyable-full">
          {truncate > 0 ? <code className="mono">{value}</code> : <span>{label ?? '手动复制完整值'}</span>}
        </span>
      )}
    </span>
  )
}
