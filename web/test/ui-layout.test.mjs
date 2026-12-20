import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = (relative) => readFileSync(new URL(`../src/${relative}`, import.meta.url), 'utf8')
const rule = (css, selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`, 'm'))
  assert.ok(match, `missing CSS rule: ${selector}`)
  return match[1]
}

test('dense tables scroll instead of clipping desktop content', () => {
  const styles = source('styles.css')
  const table = rule(styles, '.list-layout-table .table-scroll')
  assert.match(table, /overflow-x:\s*auto/)
  assert.doesNotMatch(table, /overflow-x:\s*hidden/)

  assert.match(styles, /\.data-table td\.cell-wrap,[\s\S]*?\.data-table \.cell-wrap\s*\{[\s\S]*?min-width:\s*0/)

  const component = source('components/DataTable.tsx')
  assert.match(component, /const bodyRows = Array\.from\(table\.tBodies\)/)
  assert.match(component, /bodyRows\.map\(\(row\) => row\.cells\[index\]\)/)
  assert.match(component, /dockerman\.table-natural\.v2/)
  assert.match(component, /trade\(state\.start, state\.order, state\.key, nextA, locked\.current\)/)
  assert.match(component, /if \(index < 0 \|\| start\[key\] == null \|\| locked\.includes\(key\)\)/)
  assert.match(component, /NARROW_QUERY = '\(max-width: 780px\)'/)
  assert.match(source('pages/Images.tsx'), /title: '镜像 ID', lockWidth: true/)
})

test('mobile data cards remove table-only minimum widths', () => {
  const css = source('components/data-table.css')
  const cardWrap = rule(css, '.data-card .cell-wrap')
  assert.match(cardWrap, /min-width:\s*0/)
  assert.match(cardWrap, /overflow-wrap:\s*anywhere/)
  assert.match(css, /\.data-card-field dd\s*>\s*\*\s*\{[\s\S]*?max-width:\s*100%/)
})

test('narrow cards wrap action buttons without clipping the first action', () => {
  const actions = rule(source('components/data-table.css'), '.data-card-actions .row-actions')
  assert.match(actions, /flex-wrap:\s*wrap/)
  assert.match(actions, /justify-content:\s*flex-start/)
  assert.doesNotMatch(actions, /width:\s*max-content/)
  const containers = source('pages/containers.css')
  assert.doesNotMatch(containers, /\.containers-page\s+\.container-actions\s*\{[^}]*flex-wrap:\s*nowrap/)
})

test('compose resource details wrap long values inside cards', () => {
  const css = source('pages/compose-cards.css')
  const title = rule(css, '.compose-project-title > strong')
  const pill = rule(css, '.compose-resource-pill')
  assert.match(title, /min-width:\s*0/)
  assert.match(title, /overflow-wrap:\s*anywhere/)
  assert.match(pill, /max-width:\s*100%/)
  assert.match(pill, /white-space:\s*normal/)
  assert.match(pill, /overflow-wrap:\s*anywhere/)
  assert.match(rule(css, '.compose-memory-usage'), /white-space:\s*nowrap/)

  const compose = source('pages/Compose.tsx')
  assert.match(compose, /fmtMemBytes\(sample\?\.mem_bytes\)/)
  assert.doesNotMatch(compose, /fmtMemBytes\(sample\?\.mem_limit\)|fmtBytes\(sample\?\.mem_limit\)/, 'The container card shows memory usage without a total')
})

test('secondary page toolbars expose shrink and wrap guardrails', () => {
  for (const file of ['pages/container-tools.css', 'pages/host-files.css', 'pages/navigation.css', 'pages/mcp-settings.css']) {
    const css = source(file)
    assert.match(css, /min-width:\s*0/, `${file}: flexible regions need a zero minimum`)
    assert.match(css, /max-width:\s*100%/, `${file}: flexible regions need a bounded maximum`)
  }
  assert.match(source('pages/MCPSettings.tsx'), /toolList\.length === 0/)
})

test('shared page heads keep long titles and action groups in separate flexible tracks', () => {
  const css = source('styles.css')
  assert.match(css, /\.page-head\s*>\s*:\s*first-child\s*\{[\s\S]*?flex:\s*1 1 240px/)
  assert.match(css, /\.head-actions,\s*\.op-grid,\s*\.row-actions\s*\{[\s\S]*?overflow-wrap:\s*anywhere/)
  assert.match(css, /\.log-head > \*\s*\{[\s\S]*?min-width:\s*0/)
  assert.match(css, /\.data-table td > \.tag,[\s\S]*?white-space:\s*normal/)

  const copyText = source('components/CopyText.tsx')
  assert.ok(copyText.includes("closest('dialog[open]')"))
  assert.match(copyText, /item\.host \?\? document\.body/)

  const terminal = source('pages/ContainerTerminal.tsx')
  assert.match(terminal, /className="text-muted small terminal-current"/)
})
