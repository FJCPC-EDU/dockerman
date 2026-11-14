import { useEffect, useLayoutEffect, useState } from 'react'
import Dialog from './Dialog'
import Icon from './Icon'
import { DARK_QUERY, MODES, THEMES, applyAppearance, parseAppearance, readAppearance, resolveMode, saveAppearance, type Appearance } from '../theme'

export default function ThemePicker() {
  const [appearance, setAppearance] = useState<Appearance>(readAppearance)
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(DARK_QUERY).matches)
  const [open, setOpen] = useState(false)
  const [persisted, setPersisted] = useState(true)
  const dark = resolveMode(appearance.mode, systemDark) === 'dark'
  const theme = THEMES.find((item) => item.id === appearance.theme)!

  useLayoutEffect(() => { applyAppearance(appearance, systemDark) }, [appearance, systemDark])
  useEffect(() => { setPersisted(saveAppearance(appearance)) }, [appearance])
  useEffect(() => {
    const media = window.matchMedia(DARK_QUERY)
    const sync = () => setSystemDark(media.matches)
    media.addEventListener('change', sync)
    sync()
    return () => media.removeEventListener('change', sync)
  }, [])

  function change(field: 'theme' | 'mode', value: string) {
    setAppearance((previous) => parseAppearance(JSON.stringify({ ...previous, [field]: value })))
  }

  return <>
    <div className="appearance-controls" aria-label="外观设置">
      <button type="button" className="icon-btn appearance-toggle" onClick={() => change('mode', dark ? 'light' : 'dark')} aria-label={dark ? '切换到浅色模式' : '切换到暗色模式'} title={`${dark ? '暗色' : '浅色'}${appearance.mode === 'system' ? ' · 跟随系统' : ''}，点击切换`}>
        <svg className="icon" width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{dark ? <><circle cx="12" cy="12" r="4" /><path d="M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.5 1.5 M17.5 17.5 19 19 M5 19l1.5-1.5 M17.5 6.5 19 5" /></> : <path d="M20.5 13a8.5 8.5 0 0 1-9.5-9.5A8.5 8.5 0 1 0 20.5 13Z" />}</svg>
      </button>
      <button type="button" className="btn btn-secondary btn-sm theme-picker-open" onClick={() => setOpen(true)} aria-label={`选择主题：${theme.label}`} aria-haspopup="dialog" aria-expanded={open} aria-controls="appearance-dialog"><Icon name="image" size={18} /><span>{theme.label}</span></button>
    </div>
    <Dialog open={open} title="外观设置" id="appearance-dialog" onClose={() => setOpen(false)} footer={<button type="button" className="btn btn-primary" onClick={() => setOpen(false)}>完成</button>}>
      <label className="field" htmlFor="appearance-theme"><span className="field-label" id="appearance-theme-label">主题配色</span><select id="appearance-theme" className="input" aria-labelledby="appearance-theme-label" value={appearance.theme} onChange={(event) => change('theme', event.target.value)}>{THEMES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
      <label className="field" htmlFor="appearance-mode"><span className="field-label" id="appearance-mode-label">明暗模式</span><select id="appearance-mode" className="input" aria-labelledby="appearance-mode-label" aria-describedby="appearance-mode-hint" value={appearance.mode} onChange={(event) => change('mode', event.target.value)}>{MODES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}</select><span className="field-hint" id="appearance-mode-hint">跟随系统会自动响应设备的明暗设置；右上角日/月按钮可直接切换。</span></label>
      <p className="small text-muted">只保存本浏览器的外观偏好，不保存账号、凭据或管理数据。</p>
      {!persisted && <p className="callout callout-warn" role="status">浏览器存储暂未就绪，外观在本次访问生效。</p>}
    </Dialog>
  </>
}
