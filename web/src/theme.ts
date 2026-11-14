export const APPEARANCE_KEY = 'dockerman.appearance'
export const DARK_QUERY = '(prefers-color-scheme: dark)'
export const THEMES = [
  { id: 'ocean', label: 'Ocean' },
  { id: 'github', label: 'GitHub' },
  { id: 'nord', label: 'Nord' },
  { id: 'dracula', label: 'Dracula' },
  { id: 'solarized', label: 'Solarized' },
] as const
export const MODES = [
  { id: 'light', label: '浅色（日间）' },
  { id: 'dark', label: '暗色（夜间）' },
  { id: 'system', label: '跟随系统' },
] as const
export type Appearance = { theme: typeof THEMES[number]['id']; mode: typeof MODES[number]['id'] }
const DEFAULT_APPEARANCE: Appearance = { theme: 'ocean', mode: 'system' }

export function parseAppearance(raw: string | null): Appearance {
  try {
    const value: unknown = JSON.parse(raw ?? 'null')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return { ...DEFAULT_APPEARANCE }
    return {
      theme: 'theme' in value ? THEMES.find((theme) => theme.id === value.theme)?.id ?? 'ocean' : 'ocean',
      mode: 'mode' in value ? MODES.find((mode) => mode.id === value.mode)?.id ?? 'system' : 'system',
    }
  } catch { return { ...DEFAULT_APPEARANCE } }
}

export function readAppearance(): Appearance {
  try { return parseAppearance(window.localStorage.getItem(APPEARANCE_KEY)) }
  catch { return { ...DEFAULT_APPEARANCE } }
}

export function saveAppearance(appearance: Appearance): boolean {
  try { window.localStorage.setItem(APPEARANCE_KEY, JSON.stringify({ theme: appearance.theme, mode: appearance.mode })); return true }
  catch { return false }
}

export function resolveMode(mode: Appearance['mode'], systemDark: boolean): 'light' | 'dark' {
  return mode === 'system' ? systemDark ? 'dark' : 'light' : mode
}

export function applyAppearance(appearance: Appearance, systemDark: boolean): void {
  const root = document.documentElement
  const mode = resolveMode(appearance.mode, systemDark)
  root.dataset.theme = appearance.theme
  root.dataset.mode = mode
  root.style.colorScheme = mode
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim())
}
