export async function copyText(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(value); return } catch { /* HTTP and denied clipboard access use the selection fallback. */ }
  }
  const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
  const selection = document.getSelection()
  const ranges = selection ? Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i).cloneRange()) : []
  const input = document.createElement('textarea')
  input.value = value
  input.readOnly = true
  input.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none'
  // A control inside the active dialog remains focusable while the rest of the document is inert.
  const dialogs = document.querySelectorAll('dialog[open]')
  ;(active?.closest('dialog[open]') ?? dialogs.item(dialogs.length - 1) ?? document.body).appendChild(input)
  try {
    input.focus(); input.select(); input.setSelectionRange(0, value.length)
    if (!document.execCommand('copy')) throw new Error('浏览器未完成复制，请手动复制完整值')
  } finally {
    input.remove()
    active?.focus({ preventScroll: true })
    if (selection) { selection.removeAllRanges(); ranges.forEach((range) => selection.addRange(range)) }
  }
}
