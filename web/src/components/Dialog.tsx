import { useLayoutEffect, useRef, type ReactNode } from 'react'
import Icon from './Icon'

let locks = 0
let previousOverflow = ''

// Native dialog supplies top-layer stacking, focus containment and inert background for every shared overlay.
export default function Dialog({ open, title, onClose, children, footer, headerActions, wide, variant = 'modal', closeDisabled = false, id }: {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  headerActions?: ReactNode
  wide?: boolean
  variant?: 'modal' | 'drawer' | 'nav'
  closeDisabled?: boolean
  id?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    if (!open || !ref.current) return
    const dialog = ref.current
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (locks++ === 0) { previousOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden' }
    dialog.showModal()
    const input = dialog.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled])')
    input?.focus()
    return () => {
      dialog.close()
      if (--locks === 0) document.body.style.overflow = previousOverflow
      const target = opener?.isConnected ? opener : document.querySelector<HTMLElement>('#main')
      target?.focus({ preventScroll: true })
    }
  }, [open])

  if (!open) return null
  return (
    <dialog
      ref={ref}
      id={id}
      className={`dialog ${variant} ${wide ? `${variant}-wide` : ''}`}
      aria-label={title}
      aria-modal="true"
      onCancel={(e) => { e.preventDefault(); if (!closeDisabled) onClose() }}
      onMouseDown={(e) => {
        if (closeDisabled || e.target !== e.currentTarget) return
        const r = e.currentTarget.getBoundingClientRect()
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) onClose()
      }}
    >
      <div className={`${variant === 'modal' ? 'modal' : 'drawer'}-head`}>
        <h3>{title}</h3>
        {headerActions && <div className="dialog-header-actions">{headerActions}</div>}
        <button type="button" className="icon-btn dialog-close" onClick={onClose} disabled={closeDisabled} aria-label={`关闭${title}`}><Icon name="close" size={18} /></button>
      </div>
      <div className={`${variant === 'modal' ? 'modal' : 'drawer'}-body`}>{children}</div>
      {footer && <div className={`${variant === 'modal' ? 'modal' : 'drawer'}-foot`}>{footer}</div>}
    </dialog>
  )
}
