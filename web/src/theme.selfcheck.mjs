import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { runInNewContext } from 'node:vm'
import { createServer } from 'node:http'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const compiled = ts.transpileModule(readFileSync(new URL('theme.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText
const module = { exports: {} }
new Function('module', 'exports', compiled)(module, module.exports)
const { APPEARANCE_KEY, THEMES, MODES, parseAppearance, readAppearance, saveAppearance, resolveMode } = module.exports
const css = readFileSync(new URL('styles.css', import.meta.url), 'utf8')
const ast = require('postcss').parse(css)
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8')
const bootstrap = html.match(/<script>([\s\S]*?)<\/script>/)?.[1]
assert.ok(bootstrap, 'prepaint bootstrap exists')
assert.deepEqual(THEMES.map((theme) => theme.label), ['Ocean', 'GitHub', 'Nord', 'Dracula', 'Solarized'])
assert.deepEqual(MODES.map((mode) => mode.id), ['light', 'dark', 'system'])
assert.doesNotMatch(css, /gradient\(/)
assert.match(css, /font: 14px\/1\.55/)
assert.match(css, /--radius: 10px/)

function prepaint(raw, systemDark, blocked = false) {
  const root = { dataset: {}, style: {} }
  runInNewContext(bootstrap, { document: { documentElement: root }, localStorage: { getItem: (key) => { assert.equal(key, APPEARANCE_KEY); if (blocked) throw Error('storage blocked'); return raw } }, matchMedia: () => ({ matches: systemDark }) })
  return root
}
const corrupt = [null, '', '{', 'null', 'true', '5', '"dark"', '[]', '{"theme":"missing","mode":"sepia"}', '{"theme":{},"mode":[]}']
for (const raw of [...corrupt, ...THEMES.flatMap((theme) => MODES.map((mode) => JSON.stringify({ theme: theme.id, mode: mode.id }))), '{"theme":"nord","mode":"bad"}']) {
  const preference = parseAppearance(raw)
  for (const systemDark of [false, true]) {
    const before = prepaint(raw, systemDark)
    assert.equal(before.dataset.theme, preference.theme, 'bootstrap/parser palette parity')
    assert.equal(before.dataset.mode, resolveMode(preference.mode, systemDark), 'bootstrap/parser mode parity')
    assert.equal(before.style.colorScheme, before.dataset.mode)
  }
}
for (const raw of corrupt) assert.deepEqual(parseAppearance(raw), { theme: 'ocean', mode: 'system' })
assert.equal(prepaint(null, true, true).dataset.mode, 'dark')
const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
try {
  const writes = []
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: { getItem: () => '{"theme":"github","mode":"dark","password":"ignored"}', setItem: (key, value) => writes.push([key, value]) } } })
  assert.deepEqual(readAppearance(), { theme: 'github', mode: 'dark' })
  assert.equal(saveAppearance({ ...readAppearance(), password: 'never persisted' }), true)
  assert.deepEqual(writes, [[APPEARANCE_KEY, '{"theme":"github","mode":"dark"}']])
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { get localStorage() { throw Error('storage blocked') } } })
  assert.deepEqual(readAppearance(), { theme: 'ocean', mode: 'system' })
  assert.equal(saveAppearance({ theme: 'ocean', mode: 'dark' }), false)
} finally {
  if (windowDescriptor) Object.defineProperty(globalThis, 'window', windowDescriptor)
  else delete globalThis.window
}

function tokens(theme, mode) {
  const values = {}
  ast.walkRules((rule) => {
    if (!rule.selector.startsWith(':root')) return
    const palette = rule.selector.match(/data-theme="([^"]+)"/)?.[1]
    const appearance = rule.selector.match(/data-mode="([^"]+)"/)?.[1]
    if (palette && palette !== theme || appearance && appearance !== mode) return
    rule.walkDecls((decl) => { if (decl.prop.startsWith('--')) values[decl.prop] = decl.value })
  })
  function resolve(key) { const value = values[key]; assert.ok(value, `missing ${key}`); return value.startsWith('var(') ? resolve(value.slice(4, -1)) : value }
  return resolve
}
function luminance(color) {
  const rgb = color.startsWith('#') ? color.slice(1).match(/../g).map((part) => parseInt(part, 16)) : color.match(/[\d.]+/g).slice(0, 3).map(Number)
  const linear = rgb.map((n) => { const v = n / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4 })
  return linear[0] * .2126 + linear[1] * .7152 + linear[2] * .0722
}
function contrast(a, b) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05) }
const pairs = [
  ...['--bg', '--surface', '--surface-2'].flatMap((background) => ['--text', '--muted', '--accent', '--danger', '--success', '--warn'].map((text) => [text, background])),
  ['--accent', '--accent-soft'], ['--info', '--info-soft'], ['--danger', '--danger-soft'], ['--success', '--success-soft'], ['--warn', '--warn-soft'],
  ...['--accent-soft', '--info-soft', '--danger-soft', '--success-soft', '--warn-soft'].flatMap((background) => ['--text', '--muted'].map((text) => [text, background])),
  ['--on-accent', '--accent'], ['--on-accent', '--accent-hover'], ['--on-danger', '--danger'], ['--on-danger', '--danger-hover'], ['--log-text', '--log-bg'],
  ...['--sidebar', '--sidebar-hover', '--sidebar-active'].flatMap((background) => ['--sidebar-text', '--sidebar-muted', '--on-sidebar'].map((text) => [text, background])),
]
let minimum = Infinity
for (const theme of THEMES) for (const mode of ['light', 'dark']) {
  const get = tokens(theme.id, mode)
  for (const [text, background] of pairs) {
    const ratio = contrast(get(text), get(background))
    minimum = Math.min(minimum, ratio)
    assert.ok(ratio >= 4.5, `${theme.label}/${mode}: ${text} on ${background} contrast ${ratio.toFixed(2)} < 4.5`)
  }
  assert.ok(contrast(get('--border-strong'), get('--surface')) >= 3, `${theme.label}/${mode}: input boundary contrast < 3`)
}
ast.walkDecls('font-size', (decl) => { const px = decl.value.match(/^(\d+)px/); if (px) assert.ok(Number(px[1]) >= 13, `${decl.parent.selector}: caption below 13px`) })
ast.walkRules((rule) => { if (!rule.selector.startsWith(':root')) rule.walkDecls((decl) => assert.doesNotMatch(decl.value, /#[\da-f]+\b/i, `hardcoded color in ${rule.selector}`)) })
const app = readFileSync(new URL('App.tsx', import.meta.url), 'utf8')
assert.match(app, /<Dashboard cacheKey=\{username\}/)
assert.match(app, /const username = typeof status\?\.username === 'string' \? status\.username\.trim\(\) : ''/, 'missing account identity must disable cache, not use its display fallback')
assert.ok((app.match(/clearDashboardCache\(/g) ?? []).length >= 4, 'logout/expired/failed auth clear cache')
console.log(`THEME_SELFCHECK_PASS: five palettes × three modes; corrupt/blocked storage fallback; appearance-only persistence; bootstrap parity; ${pairs.length * 10} WCAG AA color pairs (minimum ${minimum.toFixed(2)}:1); input boundaries ≥3:1; captions ≥13px; 14px body; no hardcoded surface colors`)

if (process.argv.includes('--browser')) {
  // Browser checks bundle only in memory and answer every API request with this local fixture.
  const output = require('esbuild').buildSync({ entryPoints: [fileURLToPath(new URL('main.tsx', import.meta.url))], bundle: true, format: 'iife', target: 'es2020', write: false, outfile: 'theme-app.js', define: { 'process.env.NODE_ENV': '"development"' } }).outputFiles
  const assets = new Map(output.map((file) => [file.path.endsWith('.css') ? '/theme-app.css' : '/theme-app.js', file.contents]))
  assets.set('/dockerman-icon.png', readFileSync(new URL('../public/dockerman-icon.png', import.meta.url)))
  const pageHtml = html.replace('<script type="module" src="/src/main.tsx"></script>', '<link rel="stylesheet" href="/theme-app.css"><script src="/theme-app.js"></script>')
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost')
    if (url.pathname.startsWith('/api/')) { response.writeHead(501, { 'Content-Type': 'application/json' }); response.end('{"error":"unhandled test fixture request"}'); return }
    const asset = assets.get(url.pathname)
    response.writeHead(200, { 'Content-Type': url.pathname.endsWith('.js') ? 'text/javascript' : url.pathname.endsWith('.css') ? 'text/css' : url.pathname.endsWith('.png') ? 'image/png' : 'text/html; charset=utf-8' })
    response.end(asset ?? pageHtml)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  process.env.PLAYWRIGHT_BROWSERS_PATH ??= fileURLToPath(new URL('../../.toolchain/browsers', import.meta.url))
  const { chromium } = await import(new URL('../../.toolchain/browser-tool/node_modules/playwright/index.mjs', import.meta.url))
  let browser
  const results = []
  async function geometry(page, label, width) {
    const sizes = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, font: getComputedStyle(document.body).fontSize, dialogs: [...document.querySelectorAll('dialog[open]')].map((dialog) => { const rect = dialog.getBoundingClientRect(); return { left: rect.left, right: rect.right } }), small: [...document.querySelectorAll('body *')].filter((element) => element.getClientRects().length && [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent.trim()) && parseFloat(getComputedStyle(element).fontSize) < 13).map((element) => element.className) }))
    assert.ok(sizes.doc <= width && sizes.body <= width, `${label} ${width}: document overflow ${JSON.stringify(sizes)}`)
    assert.equal(sizes.font, '14px')
    assert.deepEqual(sizes.small, [], `${label}: text below 13px`)
    for (const dialog of sizes.dialogs) assert.ok(dialog.left >= -1 && dialog.right <= width + 1, `${label}: dialog overflow`)
    return sizes
  }
  try {
    browser = await chromium.launch({ headless: true })
    for (const width of [1440, 395]) {
      const context = await browser.newContext({ viewport: { width, height: 960 }, colorScheme: 'dark' })
      await context.addInitScript((key) => { localStorage.setItem(key, '{"theme":"ocean","mode":"dark"}') }, APPEARANCE_KEY)
      const page = await context.newPage(), errors = [], unhandled = []
      page.on('pageerror', (error) => { errors.push(error.message); console.error('THEME_BROWSER_RUNTIME_ERROR:', error.stack) })
      let authenticated = true
      const disk = { available: false, images_bytes: null, containers_bytes: null, volumes_bytes: null, build_cache_bytes: null, reclaimable_bytes: null, note: 'local theme fixture' }
      await page.route('**/api/**', (route) => {
        const pathname = new URL(route.request().url()).pathname
        const fixtures = {
          '/api/auth/status': { initialized: true, authenticated, username: authenticated ? 'theme-fixture' : '', csrf: 'theme-selfcheck' },
          '/api/system': { version: 'theme-selfcheck', commit: 'local-fixture', self_update: { available: true, current_image: 'dockerman:fixture', container_name: 'theme-fixture' } },
          '/api/dashboard': { docker: { connected: true, version: 'fixture', api_version: 'fixture', host: 'fixture', os: 'fixture', arch: 'fixture', error: '' }, containers: { total: 0, running: 0, stopped: 0, paused: 0, abnormal: 0 }, images: 0, volumes: 0, projects: 0, stats: { available: false, cpu_percent: null, mem_bytes: null, mem_limit: null, net_rx: null, net_tx: null, io_read: null, io_write: null, scope: 'local fixture' }, disk, samples: [], recent_ops: [], recent_runs: [], failed_runs: [], events: [], generated_at: Date.now() / 1000 },
          '/api/tasks': { tasks: [], tz_default: 'Asia/Shanghai' }, '/api/tasks/options': { kinds: [], cron_presets: [], cleanup_categories: [], tz_default: 'Asia/Shanghai' }, '/api/runs': { runs: [] },
          '/api/compose/projects': { root: 'fixture', projects: [] }, '/api/compose/updates': { projects: [], last_scan_at: null, next_scan_at: null, scanning: false },
          '/api/containers': { connected: true, error: '', containers: [] }, '/api/images': { connected: true, error: '', images: [] }, '/api/images/updates': { settings: { enabled: false, interval_minutes: 60 }, scanning: false, started_at: null, last_scan_at: null, next_scan_at: null, results: [], error: '' },
          '/api/volumes': { connected: true, error: '', volumes: [] }, '/api/ports': { connected: true, error: '', port_rows: [], note: '' }, '/api/cleanup/preview': { disk, categories: [], warning: '' },
          '/api/notify': { config: { enabled: false, url_masked: '', configured: false, events: [], pref: {}, instance: 'fixture', test_mode: true }, results: [] },
        }
        if (pathname === '/api/auth/logout') { authenticated = false; return route.fulfill({ json: { ok: true } }) }
        if (!(pathname in fixtures)) { unhandled.push(pathname); return route.fulfill({ status: 501, json: { error: 'unhandled theme fixture' } }) }
        return route.fulfill({ json: fixtures[pathname] })
      })
      await page.route('**/theme-app.js', (route) => route.abort())
      await page.goto(base, { waitUntil: 'load' })
      assert.equal(await page.locator('html').getAttribute('data-mode'), 'dark')
      assert.ok(luminance(await page.locator('html').evaluate((element) => getComputedStyle(element).backgroundColor)) < .1, 'pre-app dark canvas is dark')
      await page.unroute('**/theme-app.js')
      await page.reload({ waitUntil: 'networkidle' })
      try { await page.getByRole('heading', { level: 1 }).waitFor({ timeout: 10000 }) }
      catch (error) { console.error('THEME_BROWSER_STARTUP:', { body: await page.locator('body').innerText(), errors, unhandled }); throw error }
      for (const path of ['/', '/tasks', '/compose', '/containers', '/images', '/volumes', '/ports', '/cleanup', '/notify']) {
        await page.goto(base + path, { waitUntil: 'networkidle' })
        await page.getByRole('heading', { level: 1 }).waitFor()
        results.push({ width, path, ...(await geometry(page, path, width)) })
      }
      const opener = page.getByRole('button', { name: /^选择主题：/ })
      await opener.click()
      assert.equal(await page.locator('#appearance-theme').evaluate((element) => element === document.activeElement), true)
      for (const theme of THEMES) for (const mode of ['light', 'dark']) {
        await page.getByLabel('主题配色', { exact: true }).selectOption(theme.id)
        await page.getByLabel('明暗模式', { exact: true }).selectOption(mode)
        await page.waitForFunction(([theme, mode]) => document.documentElement.dataset.theme === theme && document.documentElement.dataset.mode === mode, [theme.id, mode])
        await geometry(page, `${theme.label}/${mode} dialog`, width)
      }
      await page.getByLabel('明暗模式', { exact: true }).selectOption('system')
      await page.emulateMedia({ colorScheme: 'light' })
      await page.waitForFunction(() => document.documentElement.dataset.mode === 'light')
      await page.emulateMedia({ colorScheme: 'dark' })
      await page.waitForFunction(() => document.documentElement.dataset.mode === 'dark')
      await page.keyboard.press('Escape')
      assert.equal(await page.locator('dialog[open]').count(), 0)
      assert.equal(await opener.evaluate((element) => element === document.activeElement), true, 'theme opener focus restored')
      await page.getByRole('button', { name: '切换到浅色模式', exact: true }).click()
      await page.waitForFunction(() => document.documentElement.dataset.mode === 'light')
      await page.getByRole('button', { name: '切换到暗色模式', exact: true }).click()
      await page.waitForFunction(() => document.documentElement.dataset.mode === 'dark')
      await page.getByRole('button', { name: '打开账户与关于：theme-fixture', exact: true }).click()
      await page.getByRole('button', { name: '修改密码', exact: true }).click()
      assert.equal(await page.locator('dialog[open]').count(), 2)
      await geometry(page, 'password over account', width)
      await page.keyboard.press('Escape')
      assert.equal(await page.locator('dialog[open]').count(), 1)
      await page.getByRole('button', { name: '更新 DockerMan', exact: true }).click()
      assert.equal(await page.locator('dialog[open]').count(), 2)
      await page.getByLabel('使用一次性私有镜像凭据').check()
      await page.getByLabel('仓库用户名', { exact: true }).fill('test-user')
      await page.getByLabel('仓库密码 / PAT', { exact: true }).fill('test-password')
      await geometry(page, 'self-update confirmation', width)
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: '更新 DockerMan', exact: true }).click()
      assert.equal(await page.getByLabel('使用一次性私有镜像凭据').isChecked(), false)
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
      assert.equal(await page.locator('dialog[open]').count(), 0)
      await page.evaluate(() => { const log = document.createElement('pre'); log.className = 'log-body'; log.textContent = 'theme fixture log ' + 'long line '.repeat(120); document.querySelector('#main').append(log) })
      const log = await page.locator('.log-body').evaluate((element) => { const style = getComputedStyle(element); return { color: style.color, background: style.backgroundColor, font: style.fontSize } })
      assert.ok(contrast(log.color, log.background) >= 4.5)
      assert.equal(log.font, '14px')
      await geometry(page, 'long log line', width)
      await page.getByRole('button', { name: '打开账户与关于：theme-fixture', exact: true }).click()
      await page.getByRole('button', { name: '退出登录', exact: true }).click()
      await page.locator('.login-page').waitFor()
      await geometry(page, 'dark login', width)
      assert.equal(await page.locator('html').getAttribute('data-mode'), 'dark')
      const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key)), APPEARANCE_KEY)
      assert.deepEqual(Object.keys(stored).sort(), ['mode', 'theme'])
      assert.deepEqual(unhandled, [], 'all APIs stay inside the theme fixture')
      assert.deepEqual(errors, [], `runtime errors at ${width}`)
      await context.close()
    }
    console.log(`THEME_BROWSER_PASS: ${results.length} routes at 1440/395; document overflow=0; dark pre-app canvas/login/log; all palettes; live system changes; day/night toggle; focus/ESC; account/password nesting; self-update dialog/credential cleanup (no update submission)`)
  } finally {
    await browser?.close()
    await new Promise((resolve) => server.close(resolve))
  }
}
