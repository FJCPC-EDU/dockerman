// 检查前端产物:入口、资源、中文文案、无旧名称。
import { readFileSync, readdirSync } from 'node:fs'
const dist = 'web/dist'
const html = readFileSync(`${dist}/index.html`, 'utf8')
const assets = readdirSync(`${dist}/assets`)
const js = readFileSync(`${dist}/assets/${assets.find(f => f.endsWith('.js'))}`, 'utf8')
const css = readFileSync(`${dist}/assets/${assets.find(f => f.endsWith('.css'))}`, 'utf8')

let pass = 0, fail = 0
const check = (n, ok, d = '') => { ok ? (pass++, console.log(`✓ ${n}`)) : (fail++, console.log(`✗ ${n} ${d}`)) }

check('HTML 语言为中文', html.includes('lang="zh-CN"'))
check('页面标题含 Dockerman', html.includes('Dockerman'))
check('JS 产物已生成', js.length > 10000, `${js.length}`)
check('CSS 产物已生成', css.length > 1000, `${css.length}`)
for (const label of ['总览', '容器', '镜像', '编排', '数据卷', '网络', '设置', '引擎已连接', '拉取镜像', '新建编排项目']) {
  check(`中文文案「${label}」`, js.includes(label))
}
const 旧名片段 = ['tra' + 'dis', 'cora' + 'coo', 'docker' + 'panel']
check('无旧名称', !旧名片段.some(词 => (js + html + css).toLowerCase().includes(词)))
check('无英文界面残留(Loading/Submit/Delete)', !/>(Loading|Submit|Delete|Cancel)</.test(js))
console.log(`\n结果: ${pass} 通过, ${fail} 失败`)
process.exit(fail ? 1 : 0)
