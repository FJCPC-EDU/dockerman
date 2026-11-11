// 真实 NAS 设置页逐按钮审计:每个按钮点了必须有真实结果或明确报错,不能静默无效
import { chromium } from 'playwright-core'
const EXE = 'C:\\Users\\Administrator\\AppData\\Local\\ms-playwright\\chromium-1200\\chrome-win64\\chrome.exe'
const B = process.argv[2] || 'http://10.0.0.3:8081'
let pass = 0, fail = 0
const check = (n, ok, d = '') => ok ? (pass++, console.log(`  ✓ ${n}`)) : (fail++, console.log(`  ✗ ${n} ${d}`))
const kv = () => fetch(B + '/api/settings/kv', { signal: AbortSignal.timeout(15000) }).then(r => r.json())

const b = await chromium.launch({ executablePath: EXE, headless: true, args: ['--no-sandbox'] })
const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] })
const p = await ctx.newPage()
const errs = []
p.on('pageerror', e => errs.push(e.message))
p.on('dialog', d => d.accept())

const 切 = async (名) => {
  await p.locator('.settings-cats .chip', { hasText: 名 }).first().click()
  await p.waitForTimeout(600)
}
const 提示 = async () => (await p.locator('.notice').allInnerTexts()).join(' | ')

console.log('\n[设置页逐按钮审计 · 真实 NAS]')
await p.goto(B + '/settings', { waitUntil: 'networkidle' })
await p.waitForTimeout(1500)

// ---- 常规 ----
await 切('常规')
check('常规: 引擎连接卡可见', await p.locator('.setting-card', { hasText: '引擎连接' }).count() >= 1)

// 引擎地址:填非法值 -> 必须报错,不能静默
const 地址框 = p.locator('.setting-card', { hasText: '引擎连接' }).locator('input').first()
await 地址框.fill('bad://engine')
await p.locator('.setting-card', { hasText: '引擎连接' }).getByRole('button', { name: '保存并验证' }).click()
await p.waitForTimeout(1500)
check('引擎: 非法地址有明确报错', /失败|无效|错误|格式|不支持|协议/.test(await 提示()), await 提示())
await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(1200)

// 内网地址复制
await 切('常规')
const 内网chip = p.locator('.setting-card', { hasText: '引擎连接' }).locator('button.chip-blue').first()
if (await 内网chip.count()) {
  await 内网chip.click(); await p.waitForTimeout(600)
  check('内网地址: 点击有复制反馈', /已复制|剪贴板/.test(await 提示()), await 提示())
} else check('内网地址: 有地址可选', false, '未检测到地址chip')

// 外观:切换主题
const 主题前 = await p.evaluate(() => document.documentElement.getAttribute('data-theme'))
await p.locator('.setting-card', { hasText: '外观' }).getByRole('button', { name: /切换/ }).click()
await p.waitForTimeout(600)
const 主题后 = await p.evaluate(() => document.documentElement.getAttribute('data-theme'))
check('外观: 切换主题生效', 主题前 !== 主题后, `${主题前} -> ${主题后}`)

// 系统诊断导出
const 诊断r = await fetch(B + '/api/system/diagnostics', { signal: AbortSignal.timeout(15000) })
check('系统诊断: 导出接口可用', 诊断r.status === 200, String(诊断r.status))

// ---- 服务 ----
await 切('服务')
const 显隐前 = JSON.parse((await kv())['sidebar.hidden'] || '{}')
const 显隐框 = p.locator('.setting-card', { hasText: '侧边栏显隐' }).locator('input[type=checkbox]').first()
await 显隐框.click(); await p.waitForTimeout(700)
const 显隐后 = JSON.parse((await kv())['sidebar.hidden'] || '{}')
check('服务: 侧边栏显隐写入 KV', JSON.stringify(显隐前) !== JSON.stringify(显隐后), JSON.stringify(显隐后))
await 显隐框.click(); await p.waitForTimeout(500)

// AI 助手:添加连接 -> 表单;空名保存 -> 报错
const AI卡 = p.locator('.setting-card', { hasText: 'AI 助手' })
await AI卡.getByRole('button', { name: /添加连接/ }).click(); await p.waitForTimeout(400)
check('AI: 添加连接展开表单', await AI卡.locator('input[placeholder="连接名称"]').count() >= 1)
await AI卡.getByRole('button', { name: '保存' }).click(); await p.waitForTimeout(900)
check('AI: 空连接保存有明确报错', /失败|不能为空|失败:/.test(await 提示()), await 提示())

// 登录认证:未填密码启用 -> 明确提示
const 认证卡 = p.locator('.setting-card', { hasText: '登录认证' })
await 认证卡.locator('input[type=checkbox]').first().click(); await p.waitForTimeout(900)
check('认证: 未设密码启用有提示', /密码|失败|至少/.test(await 提示()), await 提示())

// ---- 部署 ----
await 切('部署')
check('部署: 部署默认值卡可见', await p.locator('.setting-card', { hasText: '部署默认值' }).count() >= 1)
const 默认卡 = p.locator('.setting-card', { hasText: '部署默认值' })
const 数字 = 默认卡.locator('input[type=number]')
await 数字.nth(0).fill('1024')
await 数字.nth(2).fill('61200'); await 数字.nth(3).fill('61300')
await 默认卡.getByRole('button', { name: /保存部署默认值/ }).click(); await p.waitForTimeout(1000)
const 默认kv = JSON.parse((await kv())['deployment.defaults'] || '{}')
check('部署默认值: 保存写入 KV', 默认kv.puid === 1024, JSON.stringify(默认kv))
await 默认卡.getByRole('button', { name: /重置/ }).click(); await p.waitForTimeout(900)
check('部署默认值: 重置有反馈', /重置|已恢复/.test(await 提示()), await 提示())

// 私有镜像仓库:添加行 -> 保存
const 仓库卡 = p.locator('.setting-card', { hasText: '私有镜像仓库' })
await 仓库卡.getByRole('button', { name: /添加仓库/ }).click(); await p.waitForTimeout(400)
const 行前 = await 仓库卡.locator('input[placeholder*="registry.example.com"]').count()
check('镜像仓库: 添加出现输入行', 行前 >= 1, String(行前))
await 仓库卡.locator('input[placeholder*="registry.example.com"]').first().fill('registry.e2e.example.com')
await 仓库卡.locator('input[placeholder="名称"]').first().fill('e2e-repo')
await 仓库卡.getByRole('button', { name: /保存仓库配置/ }).click(); await p.waitForTimeout(1200)
const 仓库r = await (await fetch(B + '/api/image-registry', { signal: AbortSignal.timeout(15000) })).json()
check('镜像仓库: 保存后接口有该仓库', (仓库r.registries || []).some(r => r.url.includes('e2e.example.com')), JSON.stringify(仓库r).slice(0, 140))
// 清理
await fetch(B + '/api/image-registry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ registries: [] }) })

// 版本更新:显示真实信息
await p.reload({ waitUntil: 'networkidle' }); await p.waitForTimeout(1200)
await 切('部署')
const 版本卡 = await p.locator('.setting-card', { hasText: '版本更新' }).innerText()
check('版本更新: 显示当前镜像', /ghcr|dockerman/.test(版本卡), 版本卡.replace(/\s+/g, ' ').slice(0, 100))

// ---- 通知 ----
await 切('通知')
const 偏好前 = (await kv())['notify.prefs'] || ''
const 偏好框 = p.locator('.setting-card', { hasText: '通知渠道' }).locator('input[type=checkbox]').first()
await 偏好框.click(); await p.waitForTimeout(800)
check('通知: 事件偏好写入 KV', ((await kv())['notify.prefs'] || '') !== 偏好前, (await kv())['notify.prefs'])

const 渠道卡 = p.locator('.setting-card', { hasText: '通知渠道' })
await 渠道卡.getByRole('button', { name: /添加渠道/ }).click(); await p.waitForTimeout(400)
check('通知: 添加渠道展开表单', await 渠道卡.locator('input[placeholder="渠道名称"]').count() >= 1)
await 渠道卡.locator('input[placeholder="渠道名称"]').fill('e2e-wh')
await 渠道卡.locator('input[placeholder*="Webhook"]').first().fill('https://example.com/hook')
await 渠道卡.getByRole('button', { name: '保存' }).click(); await p.waitForTimeout(1200)
const 渠道 = await (await fetch(B + '/api/notification-channels', { signal: AbortSignal.timeout(15000) })).json()
check('通知: 渠道保存成功', JSON.stringify(渠道).includes('e2e-wh'), JSON.stringify(渠道).slice(0, 120))
// 清理渠道
for (const ch of (Array.isArray(渠道) ? 渠道 : 渠道.channels || [])) {
  if (String(ch.name).includes('e2e-wh')) await fetch(B + '/api/notification-channels/' + ch.id, { method: 'DELETE' })
}

check('全程无 JS 错误', errs.length === 0, errs.slice(0, 3).join(' | '))
await b.close()
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)