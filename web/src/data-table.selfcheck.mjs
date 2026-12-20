import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const esbuild = require('esbuild'), React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const entry = fileURLToPath(new URL('components/DataTable.tsx', import.meta.url))
const code = esbuild.buildSync({ entryPoints: [entry], bundle: true, platform: 'node', format: 'cjs', write: false, loader: { '.css': 'empty' }, external: ['react', 'react/jsx-runtime'] }).outputFiles[0].text
const module = { exports: {} }
new Function('require', 'module', 'exports', code)(require, module, module.exports)
const DataTable = module.exports.default
const columns = [{ key: 'value', title: '值', sortValue: (r) => r.value, render: (r) => String(r.value ?? '未知') }]
const rows = Object.freeze([
  { id: 'hundred', value: 100 }, { id: 'twenty', value: 20 }, { id: 'ten', value: 10 }, { id: 'negative', value: -2 }, { id: 'tie', value: 20 },
  { id: 'null', value: null }, { id: 'nan', value: NaN }, { id: 'unknown' }, { id: 'infinite', value: Infinity }, { id: 'blank', value: '' },
].map(Object.freeze))
const props = { columns, rows, rowKey: (r) => r.id }
const render = (extra = {}) => renderToStaticMarkup(React.createElement(DataTable, { ...props, ...extra }))
const keys = (html) => [...html.matchAll(/data-row-key="([^"]+)"/g)].map((m) => m[1])
const unknown = ['null', 'nan', 'unknown', 'infinite', 'blank']
for (const [dir, expected] of [['asc', ['negative', 'ten', 'twenty', 'tie', 'hundred', ...unknown]], ['desc', ['hundred', 'twenty', 'tie', 'ten', 'negative', ...unknown]]]) {
  const extra = { defaultSort: { key: 'value', dir } }
  assert.deepEqual(keys(render(extra)), expected, `${dir}: numeric values, stable ties and unknowns last`)
  assert.deepEqual(keys(render({ ...extra, layout: 'cards' })), expected, 'Cards and table use one data pipeline')
}
assert.match(render(), /<table class="data-table">/, 'Table is the default layout')
assert.match(render({ layout: 'cards' }), /class="data-cards"/, 'Cards stay available as an explicit layout')
assert.deepEqual(keys(render()), rows.map((r) => r.id), 'No sort preserves the input order')
assert.deepEqual(rows.map((r) => r.id), ['hundred', 'twenty', 'ten', 'negative', 'tie', ...unknown], 'Sorting leaves caller rows untouched')
for (const values of [['container10', 'container2', 'Container2'], ['容器10', '容器2'], [100, '20', 2, '10']]) {
  const sample = values.map((value, i) => ({ id: String(i), value }))
  assert.deepEqual(keys(render({ rows: sample, defaultSort: { key: 'value', dir: 'asc' } })), values.length === 3 ? ['1', '2', '0'] : values.length === 2 ? ['1', '0'] : ['2', '3', '1', '0'], 'Natural names and mixed numeric strings sort numerically')
}
const selectionColumns = [
  { key: 'select', title: '选择', render: () => React.createElement('input', { type: 'checkbox', 'aria-label': '加入清理' }) },
  { key: 'category', title: '类别', sortValue: (r) => r.id, render: (r) => r.id },
  { key: 'info', title: '信息', render: () => '完整字段' },
  { key: 'act', title: '操作', render: () => React.createElement('button', { type: 'button' }, '查看详情') },
]
const selection = render({ layout: 'cards', rows: [rows[0]], columns: selectionColumns, cardFooter: (r) => React.createElement('span', { 'data-footer-key': r.id }, '真实统计'), caption: '候选对象', onRowClick() {} })
assert.match(selection, /<article[^>]+data-row-key="hundred"[^>]+class="data-card row-clickable"[^>]+tabindex="-1"/)
assert.match(selection, /data-card-header[\s\S]*?data-card-label">类别[\s\S]*?data-card-title[^>]*>hundred/)
assert.doesNotMatch(selection.match(/<header[\s\S]*?<\/header>/)[0], /checkbox/)
assert.match(selection, /data-card-fields[\s\S]*?加入清理[\s\S]*?完整字段/)
assert.match(selection, /<footer class="data-card-footer">[\s\S]*?查看详情[\s\S]*?data-footer-key="hundred"/)
assert.equal((selection.match(/查看详情/g) ?? []).length, 1, 'Action nodes are rendered exactly once, including key act')
assert.match(render({ layout: 'cards', rows: [rows[0]], columns: selectionColumns.slice(0, 3), cardFooter: () => '仅底部操作' }), /<footer class="data-card-footer">[\s\S]*?仅底部操作/)
assert.doesNotMatch(render({ layout: 'cards', rows: [rows[0]], columns: selectionColumns.slice(0, 3), cardFooter: () => null }), /data-card-footer/)
assert.match(selection, /aria-label="候选对象"/)
const hiddenLabel = render({ layout: 'cards', columns: [{ key: 'name', title: '项目', hideCardLabel: true, sortValue: () => 'alpha', render: () => 'alpha' }], rows: [rows[0]] })
assert.doesNotMatch(hiddenLabel, /data-card-label/)
assert.match(hiddenLabel, /value="name">项目<\/option>/, 'Hiding only the card label keeps the sorting label accessible')
assert.match(render({ layout: 'cards', columns: [{ key: 'first', title: '首列', render: () => '首列标题' }], rows: [rows[0]] }), /data-card-title[^>]*>首列标题/)
assert.doesNotMatch(render({ layout: 'cards', columns: [], rows: [rows[0]] }), /list-sort|data-card-title/)
assert.doesNotMatch(render({ columns: [{ key: 'time', title: '时间', sortValue: () => 1763395200, render: () => '2026-11-18 00:00' }], rows: [rows[0]] }), /aria-label="1763395200"/, 'Numeric sort keys never replace a formatted title with Unix seconds')
assert.match(render({ loading: true }), /正在刷新[\s\S]*?data-row-key="hundred"/)
assert.match(render({ error: { status: 503, message: 'stale fixture' } }), /保留上次成功的数据[\s\S]*?stale fixture[\s\S]*?data-row-key="hundred"/)
for (const [extra, state] of [[{ rows: null, loading: true }, 'loading'], [{ rows: [] }, 'empty'], [{ rows: null, error: { status: 401 } }, 'unauthorized'], [{ rows: null, error: { status: 403 } }, 'forbidden'], [{ rows: null, error: { status: 0 } }, 'disconnected']]) assert.match(render(extra), new RegExp(`state-${state}`))
assert.match(render({ defaultSort: { key: 'value', dir: 'desc' } }), /aria-sort="descending"/)
const css = ['styles.css', 'components/data-table.css', 'pages/containers.css']
  .map((path) => readFileSync(new URL(path, import.meta.url), 'utf8')).join('\n')
require('postcss').parse(css)
console.log('PASS: cards/table parity, immutable numeric and natural-name sorting, stable ties, null/undefined/NaN/infinity/blank last in both directions, first sortable title, retained checkbox/fields/footer, snapshot/error/loading and table accessibility')

const browserCode = esbuild.buildSync({
  stdin: { contents: `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import DataTable from './components/DataTable';
    import Copyable from './components/Copyable';
    const rows = [
      { id: 'row/10:[x]', name: 'container10', value: 100, group: 'active' },
      { id: 'row2', name: 'container2', value: 20, group: 'active' },
      { id: 'row1', name: 'container1', value: 10, group: 'stopped' },
      { id: 'row20', name: 'container20', value: 20, group: 'active' },
      { id: 'row30', name: 'container30', value: null, group: 'stopped' },
      { id: 'row40', name: 'container40', value: NaN, group: 'active' },
      { id: 'row50', name: 'container50', group: 'stopped' },
    ];
    window.fixtureRows = rows; window.events = [];
    const log = (type, row) => window.events.push({ type, id: row.id });
    const columns = [
      { key: 'select', title: '选择', render: (r) => <label className="check-row"><input type="checkbox" aria-label={'选择-' + r.id} onChange={() => log('check', r)} />选择</label> },
      { key: 'name', title: '名称', sortValue: (r) => r.name, render: (r) => <div className="cell-stack"><span className="fixture-name">{r.name}</span><Copyable value={'fixture/path/' + 'long-segment-'.repeat(30)} /><a href="#fixture-link" onClick={(e) => { e.preventDefault(); log('link', r) }}>查看链接</a></div> },
      { key: 'value', title: '大小', sortValue: (r) => r.value, render: (r) => String(r.value ?? '未知') },
      { key: 'state', title: '状态', sortValue: (r) => r.group, render: (r) => <span className="tag tag-muted">{r.group}</span> },
      { key: 'note', title: '完整信息', render: () => 'long-unbroken-fixture-'.repeat(12) },
      { key: 'act', title: '操作', render: (r) => <div className="row-actions container-actions">{['详情', '日志', '重启', '停止', '删除', '其他动作'].map((name) => <button key={name} type="button" className="btn btn-secondary btn-xs" onClick={() => log('button', r)}><svg width="16" height="16"><path d="M1 1h12v12H1z" /></svg>{name}</button>)}</div> },
    ];
    function Fixture() {
      const [extra, setExtra] = useState({}); window.patchFixture = (patch) => setExtra((previous) => ({ ...previous, ...patch }));
      return <main className="page containers-page"><section className="card-section"><DataTable columns={columns} rows={rows} rowKey={(r) => r.id} searchText={(r) => r.name} searchPlaceholder="搜索测试" pageSize={3} caption="测试资源" filters={[{ key: 'state', label: '状态过滤', options: [{ value: 'active', label: '运行中' }, { value: 'stopped', label: '已停止' }], apply: (r, value) => r.group === value }]} onRowClick={(r) => log('row', r)} cardFooter={(r) => <div className="fixture-stats"><span>CPU 12% · 内存 1 GB · 网络 2 MB / 3 MB · IO 4 MB / 5 MB</span><select aria-label={'操作选择-' + r.id} className="input" onChange={() => log('select', r)}><option value="ps">ps</option><option value="logs">logs</option></select><button type="button" className="btn btn-secondary btn-xs" onClick={() => log('footer', r)}>执行</button></div>} {...extra} /></section></main>;
    }
    createRoot(document.getElementById('fixture')).render(<Fixture />);
  `, loader: 'tsx', resolveDir: fileURLToPath(new URL('.', import.meta.url)), sourcefile: 'data-table-fixture.tsx' },
  bundle: true, format: 'iife', write: false, target: 'es2020', loader: { '.css': 'empty' }, define: { 'process.env.NODE_ENV': '"development"' },
}).outputFiles[0].text
process.env.PLAYWRIGHT_BROWSERS_PATH ??= fileURLToPath(new URL('../../.toolchain/browsers', import.meta.url))
const { chromium } = await import(process.env.DOCKERMAN_PLAYWRIGHT_MODULE || new URL('../../.toolchain/browser-tool/node_modules/playwright/index.mjs', import.meta.url))
const browser = await chromium.launch({ headless: true })
try {
  for (const width of [390, 395, 768, 780, 781, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 960 } }), errors = [], requests = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('**/*', (route) => { requests.push(route.request().url()); return route.abort() })
    await page.setContent(`<!doctype html><style>${css}\n.fixture-stats { display: flex; align-items: center; gap: 6px; overflow-x: auto; white-space: nowrap; min-width: 0; max-width: 100%; } .fixture-stats > * { flex: 0 0 auto; } .fixture-stats .input { width: 85px; } .page { max-width: 1100px; margin-inline: auto; }</style><div id="fixture"></div>`)
    await page.addScriptTag({ content: browserCode })
    // 未显式指定布局时：≤780px 回落卡片，宽屏用表格。
    if (width <= 780) {
      await page.locator('article.data-card').first().waitFor()
      assert.equal(await page.locator('table').count(), 0, 'Narrow viewports fall back to cards')
    } else {
      await page.locator('table.data-table').waitFor()
      assert.equal(await page.locator('article.data-card').count(), 0, 'Wide viewports default to the table layout')
      assert.equal(await page.locator('table.has-col-widths').count(), 1, 'First render measures columns even without saved widths')
      assert.deepEqual(await page.locator('tbody tr').evaluateAll((els) => els.map((el) => el.dataset.rowKey)), ['row/10:[x]', 'row2', 'row1'], 'Default table keeps the original order')
      assert.match(await page.locator('.table-count').textContent(), /共 7 条 · 原始顺序/)
    }
    await page.evaluate(() => window.patchFixture({ layout: 'cards' }))
    await page.locator('article.data-card').first().waitFor()
    const cards = page.locator('article.data-card'), field = page.getByLabel('排序字段'), direction = page.getByLabel('排序方向')
    const getKeys = () => cards.evaluateAll((elements) => elements.map((el) => el.dataset.rowKey))
    const count = page.locator('.table-count'), pager = page.locator('.pager')
    async function expectKeys(expected) { await page.waitForFunction((keys) => JSON.stringify([...document.querySelectorAll('article.data-card')].map((el) => el.dataset.rowKey)) === JSON.stringify(keys), expected); assert.deepEqual(await getKeys(), expected) }
    async function geometry(label) {
      const result = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, body: document.body.scrollWidth, grid: getComputedStyle(document.querySelector('.data-cards')).gridTemplateColumns.split(' ').length, list: (() => { const el = document.querySelector('.data-cards'), rect = el.getBoundingClientRect(), style = getComputedStyle(el); return { left: rect.left + parseFloat(style.paddingLeft), right: rect.right - parseFloat(style.paddingRight) } })(), cards: [...document.querySelectorAll('.data-card')].map((el) => ({ left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right, width: el.clientWidth, scroll: el.scrollWidth })), footers: [...document.querySelectorAll('.data-card-footer')].map((el) => ({ left: el.getBoundingClientRect().left, right: el.getBoundingClientRect().right, minWidth: getComputedStyle(el).minWidth })) }))
      assert.ok(result.document <= width && result.body <= width, `${label}/${width}: document overflow ${JSON.stringify(result)}`)
      for (const card of result.cards) assert.ok(card.left >= 0 && card.right <= width && card.scroll <= card.width, `${label}/${width}: card overflow ${JSON.stringify(card)}`)
      for (const footer of result.footers) { assert.equal(footer.minWidth, '0px'); assert.ok(footer.left >= 0 && footer.right <= width) }
      assert.equal(result.grid, 1, 'Every viewport uses a Compose-style single-column list')
      for (const card of result.cards) { assert.ok(Math.abs(card.left - result.list.left) < 1); assert.ok(Math.abs(card.right - result.list.right) < 1, 'Cards fill the list width') }
      return result
    }
    await expectKeys(['row/10:[x]', 'row2', 'row1'])
    assert.match(await count.textContent(), /共 7 条 · 原始顺序/)
    assert.equal(await cards.first().getByRole('heading').textContent().then((text) => text.startsWith('container10')), true)
    const initialGeometry = await geometry('initial')
    const card = cards.first()
    assert.equal(await card.evaluate((el) => el.tabIndex), -1, 'Cards rely on native action buttons, not an unnamed interactive article')
    assert.equal(await card.getByRole('heading', { name: 'container10', exact: true }).count(), 1, 'The title name excludes copy buttons and metadata')
    await card.locator('.fixture-name').click()
    assert.equal(await card.evaluate((el) => document.activeElement === el), true, 'Mouse-opened cards can receive returned dialog focus without a Tab stop')
    assert.equal(await page.evaluate(() => window.events.filter((e) => e.type === 'row').length), 1)
    await card.locator('.data-card-actions button svg').first().click()
    await card.locator('.data-card-actions button').first().focus(); await page.keyboard.press('Enter')
    await card.getByRole('link').click()
    await card.locator('.check-row').click()
    await card.getByLabel('操作选择-row/10:[x]', { exact: true }).selectOption('logs')
    await card.getByRole('button', { name: '执行', exact: true }).click()
    assert.equal(await page.evaluate(() => window.events.filter((e) => e.type === 'row').length), 1, 'Buttons, nested SVG, links, labels, checkbox and footer selects never trigger row clicks')
    assert.deepEqual(await page.evaluate(() => window.events.filter((e) => e.type !== 'row').map((e) => e.type)), ['button', 'button', 'link', 'check', 'select', 'footer'])
    assert.ok(await card.getByLabel('选择-row/10:[x]', { exact: true }).isChecked())
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    assert.match(await pager.textContent(), /第 2 \/ 3 页/)
    await field.selectOption('value'); await expectKeys(['row1', 'row2', 'row20'])
    assert.match(await pager.textContent(), /第 1 \/ 3 页/)
    await direction.selectOption('desc'); await expectKeys(['row/10:[x]', 'row2', 'row20'])
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await direction.selectOption('asc'); await expectKeys(['row1', 'row2', 'row20'])
    assert.match(await pager.textContent(), /第 1 \/ 3 页/, 'Changing direction resets the page')
    await direction.selectOption('desc')
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await expectKeys(['row50'])
    await field.selectOption('name'); await direction.selectOption('asc'); await expectKeys(['row1', 'row2', 'row/10:[x]'])
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await page.getByLabel('状态过滤').selectOption('active'); await expectKeys(['row2', 'row/10:[x]', 'row20'])
    assert.match(await count.textContent(), /共 4 条/); assert.match(await pager.textContent(), /第 1 \/ 2 页/)
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await page.getByLabel('状态过滤').selectOption('stopped'); await expectKeys(['row1', 'row30', 'row50'])
    await page.getByLabel('状态过滤').selectOption('')
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await page.getByLabel('搜索测试').fill('container2'); await expectKeys(['row2', 'row20'])
    assert.match(await count.textContent(), /共 2 条/); assert.equal(await pager.count(), 0)
    await page.getByLabel('搜索测试').fill('no-match'); await page.locator('.state-empty').waitFor()
    await page.getByLabel('搜索测试').fill('')
    await field.selectOption('value'); await direction.selectOption('desc')
    await page.evaluate(() => window.patchFixture({ rows: [...window.fixtureRows].reverse() }))
    await expectKeys(['row/10:[x]', 'row20', 'row2'])
    assert.equal(await field.inputValue(), 'value'); assert.equal(await direction.inputValue(), 'desc')
    await page.evaluate(() => window.patchFixture({ loading: true, error: { status: 503, message: 'refresh fixture' } }))
    await page.getByText(/保留上次成功的数据/).waitFor(); assert.match(await count.textContent(), /正在刷新/)
    await expectKeys(['row/10:[x]', 'row20', 'row2'])
    await geometry('stale refresh')
    await page.evaluate(() => window.patchFixture({ rows: null, loading: true, error: null }))
    await page.locator('.state-loading').waitFor(); assert.equal(await cards.count(), 0)
    await page.evaluate(() => window.patchFixture({ rows: [], loading: false }))
    await page.locator('.state-empty').waitFor(); assert.match(await count.textContent(), /共 0 条/)
    await page.evaluate(() => window.patchFixture({ rows: [...window.fixtureRows].reverse() }))
    await expectKeys(['row/10:[x]', 'row20', 'row2'])
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await page.getByRole('button', { name: '原始顺序', exact: true }).click(); await expectKeys(['row50', 'row40', 'row30'])
    assert.match(await pager.textContent(), /第 1 \/ 3 页/, 'Original order resets the page')
    assert.equal(await direction.isDisabled(), true)
    await page.evaluate(() => window.patchFixture({ layout: 'table' }))
    await page.locator('table.data-table').waitFor()
    assert.deepEqual(await page.locator('tbody tr').evaluateAll((els) => els.map((el) => el.dataset.rowKey)), ['row50', 'row40', 'row30'])
    await page.getByRole('button', { name: '按大小排序', exact: true }).click()
    assert.equal(await page.locator('th[aria-sort="ascending"]').textContent().then((text) => text.includes('大小')), true)
    assert.deepEqual(await page.locator('tbody tr').evaluateAll((els) => els.map((el) => el.dataset.rowKey)), ['row1', 'row20', 'row2'])
    await page.locator('tbody tr').first().focus(); await page.keyboard.press('Space')
    assert.equal(await page.evaluate(() => window.events.filter((e) => e.type === 'row').length), 2, 'Table uses the same row keyboard interaction')
    await page.locator('tbody tr').first().getByRole('button', { name: '详情', exact: true }).focus(); await page.keyboard.press('Enter')
    assert.equal(await page.evaluate(() => window.events.filter((e) => e.type === 'row').length), 2, 'Table buttons keep the same click isolation')
    const tableWidth = await page.evaluate(() => ({ document: document.documentElement.scrollWidth, body: document.body.scrollWidth }))
    assert.ok(tableWidth.document <= width && tableWidth.body <= width, `Table internal scroll stays contained at ${width}`)
    assert.deepEqual(errors, []); assert.deepEqual(requests, [], 'Only in-memory local fixtures run; no API or external requests')
    console.log(`PASS: Chromium ${width}px document/body ${initialGeometry.document}/${initialGeometry.body}, ${initialGeometry.grid} card column(s), no card/footer overflow; keyboard/click isolation, pagination reset on search/filter/field/direction/original order, stable rows replacement/sort retention, stale loading/error and explicit table parity`)
    await page.close()
  }
} finally { await browser.close() }
