import { type MouseEvent, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { copyText } from './clipboard'
import './copy-text.css'

interface Bubble { id: number; x: number; y: number; text: string; host: Element | null }
let seq = 0

// 点击即复制：没有图标也没有“复制”按钮，成功提示从指针位置往上飘并淡出。
export default function CopyText({ value, display, mono = false, className = '', title }: {
  value: string
  display?: string
  mono?: boolean
  className?: string
  title?: string
}) {
  const [bubbles, setBubbles] = useState<Bubble[]>([])
  const timers = useRef<number[]>([])
  useEffect(() => () => { for (const timer of timers.current) window.clearTimeout(timer) }, [])

  function bubble(text: string, x: number, y: number, host: Element | null) {
    const id = ++seq
    setBubbles((list) => [...list.slice(-4), { id, x, y, text, host }])
    timers.current.push(window.setTimeout(() => setBubbles((list) => list.filter((item) => item.id !== id)), 900))
  }

  async function onClick(e: MouseEvent<HTMLButtonElement>) {
    e.stopPropagation(); e.preventDefault()
    if (!value) return
    const x = e.clientX, y = e.clientY
    const host = e.currentTarget.closest('dialog[open]')
    try { await copyText(value); bubble('复制成功', x, y, host) }
    catch { bubble('复制失败，请手动选择', x, y, host) }
  }

  const shown = display ?? value
  return (
    <>
      <button type="button" className={`copy-text${mono ? ' mono' : ''}${className ? ` ${className}` : ''}`} disabled={!value}
        title={title ?? `${value}\n点击复制`} aria-label={`${shown || value}（点击复制）`} onClick={(e) => void onClick(e)}>
        <span className="copy-text-value">{shown || '—'}</span>
      </button>
      {bubbles.length > 0 && <>{bubbles.map((item) => createPortal(
        <span className="copy-bubble" style={{ left: item.x, top: item.y }} role="status">{item.text}</span>,
        item.host ?? document.body,
        item.id,
      ))}</>}
    </>
  )
}