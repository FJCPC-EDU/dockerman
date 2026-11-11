import { useEffect, useState } from 'react'
import { api } from './api'
import { 图标 } from './icons'

type 变更行 = { kind: string; text: string; old: number; new: number }

// 对齐原项目 ComposeChangePreview.vue:保存前展示 compose 行级变更。
export function 编排变更预览弹窗({ 原名, before, after, 关闭, 确认保存 }: {
  原名: string; before: string; after: string; 关闭: () => void; 确认保存: () => void
}) {
  const [结果, 设结果] = useState<{
    hasChanges: boolean; added: number; removed: number; lines: 变更行[]
  } | null>(null)
  const [载入, 设载入] = useState(true)
  const [错误, 设错误] = useState('')

  useEffect(() => {
    let 有效 = true
    api.编排变更对比(before, after)
      .then(r => { if (有效) 设结果(r) })
      .catch(e => { if (有效) 设错误((e as Error).message) })
      .finally(() => { if (有效) 设载入(false) })
    return () => { 有效 = false }
  }, [before, after])

  const 颜色 = (kind: string) => kind === 'added' ? 'var(--green-500)' : kind === 'removed' ? 'var(--red-500)' : 'var(--ink-4)'
  const 标记 = (kind: string) => kind === 'added' ? '+' : kind === 'removed' ? '-' : ' '

  return <div className="modal-mask" onClick={关闭}>
    <div className="modal" style={{ width: 'min(720px, 100%)' }} onClick={e => e.stopPropagation()}
      role="dialog" aria-modal="true" aria-label="配置变更预览">
      <div className="modal-head">
        <h3 className="modal-title">配置变更预览 · {原名}</h3>
        <button className="icon-btn" onClick={关闭} title="关闭">✕</button>
      </div>
      <div className="modal-body">
        {载入 && <div className="setting-hint">正在计算变更…</div>}
        {错误 && <div className="notice err">⚠ {错误}</div>}
        {结果 && <>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: '.9rem' }}>{结果.hasChanges ? `${结果.added + 结果.removed} 项变更` : '配置未发生变化'}</strong>
            {结果.added > 0 && <span className="chip chip-green">新增 {结果.added}</span>}
            {结果.removed > 0 && <span className="chip chip-red">删除 {结果.removed}</span>}
          </div>
          {结果.hasChanges ? <div className="compose-diff" style={{ maxHeight: 340, overflow: 'auto', fontFamily: 'var(--font-mono)', fontSize: '.72rem', lineHeight: 1.7 }}>
            {结果.lines.map((l, i) => <div key={i} style={{
              display: 'flex', gap: 8, padding: '0 6px',
              background: l.kind === 'added' ? 'rgba(34,197,94,.10)' : l.kind === 'removed' ? 'rgba(239,68,68,.10)' : 'transparent',
              color: 颜色(l.kind),
            }}>
              <span style={{ width: 12, flex: '0 0 auto', userSelect: 'none' }}>{标记(l.kind)}</span>
              <span style={{ width: 28, flex: '0 0 auto', textAlign: 'right', opacity: .6 }}>{l.old || ''}</span>
              <span style={{ width: 28, flex: '0 0 auto', textAlign: 'right', opacity: .6 }}>{l.new || ''}</span>
              <span style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>{l.text || ' '}</span>
            </div>)}
          </div> : <div className="setting-hint">内容与当前文件一致,无需保存。</div>}
        </>}
      </div>
      <div className="modal-foot">
        <button className="btn" onClick={关闭}>返回编辑</button>
        <button className="btn btn-primary" disabled={载入 || !!错误 || !结果?.hasChanges}
          onClick={确认保存}><图标 名="勾选圆" 尺寸={13} />确认保存</button>
      </div>
    </div>
  </div>
}