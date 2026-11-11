const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/导航页.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('function 重建()')) { console.log('已打过补丁'); process.exit(0) }

// 解构 设消息
c = c.replace('const { 错误, 消息, 执行 } = 用操作()', 'const { 错误, 消息, 执行, 设消息 } = 用操作()')

// 重建函数
const 新函数 = [
  '  async function 重建() {',
  '    await 执行(\'rebuild\', async () => {',
  '      const r = await api.重建导航()',
  '      await 刷新()',
  '      设消息(r.message + (r.removed ? ` · 清理 ${r.removed} 个失效配置` : \' · 无失效配置\'))',
  '    })',
  '  }',
  '',
  '  async function 加分类() {',
].join('\n')
if (!c.includes('  async function 加分类() {')) { console.log('未找到加分类'); process.exit(1) }
c = c.replace('  async function 加分类() {', 新函数)

// 工具栏按钮
const 旧按钮 = '        <button className="btn" onClick={() => 设分类弹窗(true)}><图标 名="设置" 尺寸={14} />分类管理</button>'
const 新按钮 = '        <button className="btn" title="清理已不存在容器的导航配置" onClick={() => void 重建()}>\n' +
  '          <图标 名="重放" 尺寸={14} />重建导航</button>\n' + 旧按钮
if (!c.includes(旧按钮)) { console.log('未找到分类管理按钮'); process.exit(1) }
c = c.replace(旧按钮, 新按钮)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')