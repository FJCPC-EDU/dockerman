const fs = require('fs')
const css = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/style.css'
let c = fs.readFileSync(css, 'utf8')
if (c.includes('[data-theme="dark"]')) { console.log('主题CSS已存在'); }
else {
  c += `
/* ================= 主题 ================= */
/* 主题只用 CSS 变量覆盖实现:页面所有颜色都引用这些变量,因此切换即时生效。 */
[data-theme="violet"] {
  --green-500:#8b5cf6; --green-600:#7c3aed; --green-700:#6d28d9;
  --green-50:#f5f3ff; --green-100:#ede9fe; --green-200:#ddd6fe;
}
[data-theme="amber"] {
  --green-500:#f59e0b; --green-600:#d97706; --green-700:#b45309;
  --green-50:#fffbeb; --green-100:#fef3c7; --green-200:#fde68a;
}
[data-theme="periwinkle"] {
  --green-500:#6366f1; --green-600:#4f46e5; --green-700:#4338ca;
  --green-50:#eef2ff; --green-100:#e0e7ff; --green-200:#c7d2fe;
}
[data-theme="magenta"] {
  --green-500:#ec4899; --green-600:#db2777; --green-700:#be185d;
  --green-50:#fdf2f8; --green-100:#fce7f3; --green-200:#fbcfe8;
}
[data-theme="mocha"] {
  --green-500:#a16207; --green-600:#854d0e; --green-700:#713f12;
  --green-50:#fdf8f3; --green-100:#f5e9d7; --green-200:#e7d3b5;
}
[data-theme="orchid"] {
  --green-500:#a855f7; --green-600:#9333ea; --green-700:#7e22ce;
  --green-50:#faf5ff; --green-100:#f3e8ff; --green-200:#e9d5ff;
}
[data-theme="tangerine"] {
  --green-500:#f97316; --green-600:#ea580c; --green-700:#c2410c;
  --green-50:#fff7ed; --green-100:#ffedd5; --green-200:#fed7aa;
}

/* 夜间主题:整站深色,accent 用青绿以保持可读性。 */
[data-theme="dark"] {
  --bg:#0b1220; --bg-soft:#121c2e; --surface:#16202f;
  --ink:#e8eef7; --ink-2:#a8b8cd; --ink-3:#8296ad; --ink-4:#61748c;
  --line:#22304a; --line-2:#2d3e59; --line-3:#3b5070;
  --sidebar-bg:#0e1726;
  --green-500:#10b981; --green-600:#059669; --green-700:#047857;
  --green-50:#0b2a20; --green-100:#123f2f; --green-200:#18553f;
  --blue-50:#0d2137; --blue-100:#123253; --blue-200:#173f66;
  --orange-50:#2b2009; --orange-100:#3d2b0c; --orange-200:#523a10;
  --red-50:#2b1214; --red-100:#3d191c; --red-200:#521f23;
  --violet-50:#1a1530; --violet-100:#231d3f; --violet-200:#2d2550;
  --cyan-50:#072430; --cyan-100:#0c3244; --cyan-200:#124157;
  --shadow-card:0 1px 2px rgba(0,0,0,.45), 0 6px 16px -6px rgba(0,0,0,.6);
  --shadow-panel:0 2px 4px rgba(0,0,0,.45), 0 12px 28px -10px rgba(0,0,0,.65);
  color-scheme: dark;
}
[data-theme="dark"] body { background: var(--bg); color: var(--ink); }
[data-theme="dark"] .input,
[data-theme="dark"] select,
[data-theme="dark"] textarea { background: #0f1826; color: var(--ink); border-color: var(--line-2); }
[data-theme="dark"] .compose-input,
[data-theme="dark"] .compose-view { background: #0c1421; color: #cfe0f5; }
/* 主题切换过渡 */
body, .card, .sidebar, .header, .modal, .input { transition: background-color .18s ease, color .18s ease, border-color .18s ease; }
`
  fs.writeFileSync(css, c, 'utf8')
  console.log('主题 CSS 已追加')
}

// 主题列表加入 dark(夜间)
for (const p of ['C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/App.tsx',
                 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/设置.tsx']) {
  let t = fs.readFileSync(p, 'utf8')
  if (t.includes("'dark'")) { console.log(p.split('/').pop(), '已含 dark'); continue }
  t = t.replace(`['forest', 'violet', 'amber', 'periwinkle', 'magenta', 'mocha', 'orchid', 'tangerine']`,
                `['forest', 'dark', 'violet', 'amber', 'periwinkle', 'magenta', 'mocha', 'orchid', 'tangerine']`)
  if (p.endsWith('设置.tsx')) {
    t = t.replace(`  forest: '森林绿', violet: '紫罗兰',`,
                  `  forest: '森林绿', dark: '夜间', violet: '紫罗兰',`)
  }
  fs.writeFileSync(p, t, 'utf8')
  console.log(p.split('/').pop(), '主题列表已更新')
}