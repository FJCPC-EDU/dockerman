const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/容器.tsx'
let c = fs.readFileSync(p, 'utf8')
if (c.includes('端口单元格')) { console.log('列已改过'); }

// 1. 演示行:每个 端口: 'A:B' 后补 端口列表
c = c.replace(/端口: '(\d+):(\d+)', 自身: false, 备注: ''/g,
  (_, pub, pri) => `端口: '${pub}:${pri}', 端口列表: [{ IP: '0.0.0.0', PrivatePort: ${pri}, PublicPort: ${pub}, Type: 'tcp' }], 自身: false, 备注: ''`)

// 2. 实时行映射:补 端口列表
c = c.replace(
  `        端口: c.Ports?.[0] ? \`\${c.Ports[0].PublicPort}:\${c.Ports[0].PrivatePort}\` : '-',`,
  `        端口: c.Ports?.[0] ? \`\${c.Ports[0].PublicPort}:\${c.Ports[0].PrivatePort}\` : '-',
        端口列表: c.Ports ?? [],`
)

// 3. 端口列渲染改用新组件
c = c.replace(
  `        { 键: '端口', 标题: '端口', 宽: '120px', 渲染: r => <span className="mono-link">{r.端口}</span> },`,
  `        { 键: '端口', 标题: '端口', 宽: '120px', 渲染: r => <端口单元格 文本={r.端口} 端口列表={r.端口列表 ?? []} /> },`
)

fs.writeFileSync(p, c, 'utf8')
console.log('完成')

// 4. CSS
const cssPath = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/style.css'
let css = fs.readFileSync(cssPath, 'utf8')
if (!css.includes('.port-cell-multi')) {
  css += `
/* 容器端口链接(对照原项目 PortLinksCell) */
.port-jump { color: var(--blue-600); text-decoration: none; }
.port-jump:hover { text-decoration: underline; }
.port-cell-multi { position: relative; cursor: pointer; outline: none; }
.port-popover {
  display: none; position: absolute; z-index: 30; top: 100%; left: 0; min-width: 220px;
  padding: 8px; background: var(--surface, #fff); border: 1px solid var(--border);
  border-radius: 8px; box-shadow: 0 8px 24px rgba(0,0,0,.14); flex-direction: column; gap: 4px;
}
.port-cell-multi:hover .port-popover, .port-cell-multi:focus .port-popover { display: flex; }
.port-popover-title { font-size: .68rem; color: var(--ink-4); margin-bottom: 2px; }
.port-popover .port-jump { font-size: .72rem; font-family: var(--font-mono); padding: 2px 0; }
`
  fs.writeFileSync(cssPath, css, 'utf8')
  console.log('CSS 完成')
} else {
  console.log('CSS 已存在')
}