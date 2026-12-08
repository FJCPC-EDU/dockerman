import { useEffect, useState } from 'react'
import { Modal } from './Modal'

export interface ConfirmSpec {
  title: string
  objects: string[]
  impact: string
  deletesData: boolean
  confirmLabel?: string
  extra?: string
}

export default function ConfirmDialog({ spec, busy, onCancel, onConfirm }: {
  spec: ConfirmSpec | null
  busy?: boolean
  onCancel: () => void
  onConfirm: () => void
}) {
  const [acknowledged, setAcknowledged] = useState(false)
  useEffect(() => { setAcknowledged(false) }, [spec?.title])
  return (
    <Modal
      open={spec !== null}
      title={spec?.title ?? '危险操作确认'}
      onClose={onCancel}
      closeDisabled={busy}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onCancel} disabled={busy}>取消</button>
          <button type="button" className="btn btn-danger" onClick={() => { if (spec?.deletesData && !acknowledged) setAcknowledged(true); else onConfirm() }} disabled={busy} aria-busy={busy}>
            {busy ? '处理中…' : spec?.deletesData && !acknowledged ? '我已阅读影响，继续确认' : spec?.confirmLabel ?? '确认执行'}
          </button>
        </>
      }
    >
      {spec && (
        <div className="confirm-body">
          <div className="confirm-line"><strong>操作对象（{spec.objects.length} 项）：</strong></div>
          <ul className="confirm-list">
            {spec.objects.map((o, i) => <li key={`${o}-${i}`}>{o}</li>)}
          </ul>
          <div className="confirm-line"><strong>影响：</strong>{spec.impact}</div>
          <div className="confirm-line">
            <strong>是否删除数据：</strong>
            <span className={spec.deletesData ? 'text-danger' : 'text-muted'}>
              {spec.deletesData ? '会删除数据' : '不删除数据'}
            </span>
          </div>
          {spec.deletesData && (
            <div className="callout callout-danger">此操作删除的数据不可恢复，请确认已备份。</div>
          )}
          {spec.extra && <div className="callout callout-warn">{spec.extra}</div>}
        </div>
      )}
    </Modal>
  )
}
