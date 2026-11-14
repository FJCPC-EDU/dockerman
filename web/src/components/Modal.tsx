import { type ReactNode } from 'react'
import Dialog from './Dialog'

interface ModalProps {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
  headerActions?: ReactNode
  wide?: boolean
  closeDisabled?: boolean
}

export function Modal(props: ModalProps) {
  return <Dialog {...props} />
}

export function Field({ label, hint, children, htmlFor }: {
  label: string; hint?: string; children: ReactNode; htmlFor?: string
}) {
  return (
    <label className="field" htmlFor={htmlFor}>
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  )
}
