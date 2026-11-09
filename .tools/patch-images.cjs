const fs = require('fs')
const p = 'C:/Users/Administrator/Desktop/deepseek/dockerman/web/src/pages/镜像.tsx'
let c = fs.readFileSync(p, 'utf8')

// --- 状态 ---
c = c.replace(
  `  const [更新目标, 设更新目标] = useState<行 | null>(null)\n`,
  `  const [更新目标, 设更新目标] = useState<行 | null>(null)
  const [历史目标, 设历史目标] = useState<行 | null>(null)
  const [历史层, 设历史层] = useState<{ Id: string; Created: number; CreatedBy: string; Size: number; Comment: string }[]>([])
  const [导入中, 设导入中] = useState(false)
  const 文件输入 = useRef<HTMLInputElement>(null)
`)
c = c.replace("import { useEffect, useState } from 'react'", "import { useEffect, useRef, useState } from 'react'")

// --- 运行容器:真正创建容器 ---
c = c.replace(
  `  { 标签: '运行', 图标名: '播放', 样式: 'soft' as const, 点击: () => { 设镜像名(\`\${r.名}:\${r.标签 || 'latest'}\`); 设拉取弹窗(true) } },`,
  `  { 标签: '运行', 图标名: '播放', 样式: 'soft' as const, 点击: () => void 运行容器(r) },
          { 标签: '导出', 图标名: '下载', 样式: 'blue' as const, 点击: () => { window.location.href = api.镜像导出地址(r.完整ID) } },
          { 标签: '构建历史', 图标名: '时钟', 样式: 'blue' as const, 点击: () => void 打开历史(r) },`
)

// --- 行操作:加导出/历史 ---
c = c.replace(
  `          { 图标名: '标签', 色调: 'green' as const, 标题: '打标签', 点击: () => { 设选中(i); 设标签弹窗(true); 设仓库(r.名.split('/').pop() || ''); 设标签值(r.标签 || 'latest') } },
          { 图标名: '删除', 色调: 'red' as const, 标题: '删除', 点击: () => { 设选中(i); 删除(r) } },`,
  `          { 图标名: '下载', 色调: 'green' as const, 标题: '导出', 点击: () => { window.location.href = api.镜像导出地址(r.完整ID) } },
          { 图标名: '时钟', 色调: 'blue' as const, 标题: '构建历史', 点击: () => void 打开历史(r) },
          { 图标名: '标签', 色调: 'green' as const, 标题: '打标签', 点击: () => { 设选中(i); 设标签弹窗(true); 设仓库(r.名.split('/').pop() || ''); 设标签值(r.标签 || 'latest') } },
          { 图标名: '删除', 色调: 'red' as const, 标题: '删除', 点击: () => { 设选中(i); 删除(r) } },`
)

// --- 工具栏:导入/应用更新/批量删除 ---
c = c.replace(
  `      右侧上: <button className="btn btn-warn" disabled={检测中} onClick={() => void 检测更新()}>
        <图标 名="刷新" 尺寸={14} />{检测中 ? '检测中…' : '检测更新'}
      </button>,`,
  `      可多选: true,
      批量操作: [{ 标签: '批量删除', 图标: '删除', 危险: true, 执行: (行s: 行[]) => void 批量删除(行s) }],
      右侧上: <>
        <input ref={文件输入} type="file" accept=".tar,.tar.gz,.tgz" style={{ display: 'none' }}
          onChange={e => { const f = e.target.files?.[0]; if (f) void 导入(f); e.target.value = '' }} />
        <button className="btn" disabled={导入中} onClick={() => 文件输入.current?.click()} title="从 tar 文件导入镜像">
          <图标 名="文件" 尺寸={14} />{导入中 ? '导入中…' : '导入'}
        </button>
        <button className="btn btn-warn" disabled={检测中} onClick={() => void 检测更新()}>
          <图标 名="刷新" 尺寸={14} />{检测中 ? '检测中…' : '检测更新'}
        </button>
        {可更新数 > 0 && <button className="btn btn-primary" onClick={() => void 应用全部更新()}>
          <图标 名="下载" 尺寸={14} />应用全部更新({可更新数})
        </button>}
      </>,`
)

// --- 函数:插入到 提交标签 之后 ---
const 锚 = `  return <>`
const 新函数 = `  async function 运行容器(r: 行) {
    const 镜像 = r.全部标签[0] || \`\${r.名}:\${r.标签 || 'latest'}\`
    const 名称 = window.prompt('容器名称(留空由 Docker 自动生成):', r.名.split('/').pop() || '')
    if (名称 === null) return
    await 执行('run', async () => {
      await api.创建容器({ name: 名称.trim() || undefined, image: 镜像 })
      设消息(\`已从「\${镜像}」创建容器\`)
    })
  }

  async function 打开历史(r: 行) {
    设历史目标(r); 设历史层([])
    try { 设历史层(await api.镜像历史(r.完整ID)) }
    catch (e) { 设错误((e as Error).message) }
  }

  async function 导入(f: File) {
    设导入中(true)
    try {
      const res = await api.导入镜像(f)
      设消息(res.message + (res.output ? ': ' + res.output.slice(0, 120) : ''))
      await 刷新()
    } catch (e) { 设错误((e as Error).message) }
    finally { 设导入中(false) }
  }

  async function 应用全部更新() {
    if (!window.confirm('确定拉取所有可更新的镜像吗?')) return
    await 执行('apply', async () => {
      const r = await api.应用全部镜像更新()
      const 失败 = Object.entries(r.results).filter(([, v]) => v.startsWith('失败'))
      设消息(r.message + (失败.length ? ';失败: ' + 失败.map(([k]) => k).join(', ') : ''))
      await 刷新()
      const 新结果 = await api.镜像更新结果()
      设更新表(新结果.updates || {})
    })
  }

  async function 批量删除(行s: 行[]) {
    const ids = 行s.map(x => x.完整ID).filter(Boolean)
    if (!ids.length) return
    if (!window.confirm(\`确定删除选中的 \${ids.length} 个镜像吗?\`)) return
    await 执行('bulkdel', async () => {
      const r = await api.批量删除镜像(ids, true)
      if (r.failed?.length) 设错误('部分失败: ' + r.failed.join(';'))
      else 设消息(\`已删除 \${r.ok} 个镜像\`)
      await 刷新()
    })
  }

`
if (!c.includes('async function 运行容器(')) {
  c = c.replace(锚, 新函数 + 锚)
  console.log('已插入函数')
}

// --- 历史弹窗:插在 更新目标 弹窗之前 ---
const 锚2 = `    {更新目标 && <div className="modal-mask"`
const 历史弹窗 = `    {历史目标 && <div className="modal-mask" onClick={() => 设历史目标(null)}>
      <div className="modal" style={{ width: 'min(760px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="构建历史">
        <div className="modal-head">
          <h3 className="modal-title">构建历史 · {历史目标.名}</h3>
          <button className="icon-btn" onClick={() => 设历史目标(null)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          {历史层.length === 0 && <div className="palette-empty">暂无历史层或读取中…</div>}
          {[...历史层].reverse().map((l, i) => <div className="history-row" key={i}>
            <span className="mono-nowrap" style={{ fontSize: '.7rem', color: 'var(--ink-4)', minWidth: 90 }}>
              {l.Id === '<missing>' ? '<missing>' : l.Id.replace('sha256:', '').slice(0, 12)}
            </span>
            <span style={{ flex: 1, fontSize: '.74rem', fontFamily: 'var(--font-mono)' }} title={l.CreatedBy}>
              {(l.CreatedBy || '-').slice(0, 110)}
            </span>
            <span style={{ fontSize: '.7rem', color: 'var(--ink-4)' }}>{格式化(l.Size)}</span>
          </div>)}
        </div>
        <div className="modal-foot"><button className="btn btn-primary" onClick={() => 设历史目标(null)}>关闭</button></div>
      </div>
    </div>}

`
if (!c.includes('构建历史 ·')) {
  c = c.replace(锚2, 历史弹窗 + 锚2)
  console.log('已插入历史弹窗')
}

fs.writeFileSync(p, c, 'utf8')
console.log('完成')