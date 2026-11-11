import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 编排项目 } from '../types'
import { 资源页 } from '../资源页'
import { 名称单元格, 详情面板, 用操作, 提示条, 表单弹窗 } from '../ui'
import { 图标 } from '../icons'
import { 编排AI生成弹窗 } from '../编排AI生成'
import { 编排变更预览弹窗 } from '../编排变更预览'

const 示例 = `services:
  relay:
    image: mawjgit/heart-rate-share:latest
    ports:
      - "8765:8765"
    restart: unless-stopped
`

// 根目录最后一级 + 项目名,避免绝对路径撑爆表格
function 相对路径(root: string, name: string) {
  const 末级 = root.split(/[\\/]/).filter(Boolean).pop() || root
  return `${末级}/${name}`
}

type 快照 = { id: number; hash: string; createdAt: string; size: number }

function 时间(s: string) {
  const d = new Date(s)
  if (Number.isNaN(d.getTime())) return s
  return d.toLocaleString('zh-CN', { hour12: false })
}

export function 编排页() {
  const [列表, 设列表] = useState<编排项目[] | null>(null)
  const [选中, 设选中] = useState(0)
  const [compose, 设compose] = useState('')
  const [编辑中, 设编辑中] = useState(false)
  const [草稿, 设草稿] = useState('')
  const [新建中, 设新建中] = useState(false)
  const [新名, 设新名] = useState('')
  const [新内容, 设新内容] = useState(示例)
  const [备注表, 设备注表] = useState<Record<string, string>>({})
  const [备注弹窗, 设备注弹窗] = useState<{ 项目: string; 值: string } | null>(null)
  const [日志弹窗, 设日志弹窗] = useState<{ 项目: string; 内容: string; 载入中: boolean } | null>(null)
  const [历史弹窗, 设历史弹窗] = useState<{ 项目: string; 列表: 快照[]; 预览?: { id: number; content: string } } | null>(null)
  const [导入弹窗, 设导入弹窗] = useState(false)
  const [提交中, 设提交中] = useState(false)
  const [预检结果, 设预检结果] = useState<{
    valid: boolean; services: number; images: string[]; ports: string[]
    issues: { level: string; message: string }[]; summary: string
  } | null>(null)
  const [预检中, 设预检中] = useState(false)
  const [AI生成打开, 设AI生成打开] = useState(false)
  const [变更预览打开, 设变更预览打开] = useState(false)
  const [有Git来源, 设有Git来源] = useState(false)
  const { 错误, 消息, 执行, 设消息 } = 用操作()

  const 刷新 = () => api.项目列表().then(async l => {
    设列表(l)
    // 备注是独立存储,列表刷新时一并取回
    const 表: Record<string, string> = {}
    await Promise.all(l.map(async p => {
      try { 表[p.name] = (await api.读备注(p.name)).remark } catch { 表[p.name] = '' }
    }))
    设备注表(表)
  }).catch(e => 执行('load', () => Promise.reject(e)))

  useEffect(() => {
    刷新()
    // 从应用商店点「部署」跳过来时,自动打开新建表单并预填名称
    try {
      const 待建 = sessionStorage.getItem('dockerman:newProject')
      if (待建) { sessionStorage.removeItem('dockerman:newProject'); 设新名(待建); 设新建中(true) }
    } catch { /* 隐私模式忽略 */ }
  }, [])

  const 行 = 列表 ?? []
  const 当前 = 行[选中]

  useEffect(() => {
    if (!当前) { 设compose(''); 设有Git来源(false); return }
    api.读compose(当前.name).then(r => 设compose(r.compose)).catch(e => 设compose('# 读取失败: ' + e.message))
    api.Git来源(当前.name).then(g => 设有Git来源(g.hasSource)).catch(() => 设有Git来源(false))
  }, [当前?.name])

  const 运行中 = 行.filter(r => r.status === '运行中').length
  const 部分 = 行.filter(r => r.status === '部分运行').length
  const 停止 = 行.filter(r => r.status === '已停止' || r.status === '未部署').length
  const 总服务 = 行.reduce((a, r) => a + r.services, 0)

  async function 操作(action: 'start' | 'stop' | 'restart') {
    if (!当前) return
    await 执行(action, async () => { await api.项目操作(当前.name, action); await 刷新() },
      `项目「${当前.name}」${action === 'start' ? '已启动' : action === 'stop' ? '已停止' : '已重启'}`)
  }

  async function 预检() {
    if (!草稿.trim()) { 设预检结果(null); return }
    设预检中(true)
    try { 设预检结果(await api.编排预检(草稿)) }
    catch { 设预检结果(null) }
    finally { 设预检中(false) }
  }

  async function 保存() {
    if (!当前) return
    if (草稿 === compose) { 设消息('内容没有变化'); 设编辑中(false); return }
    设变更预览打开(true)
  }

  async function 确认保存() {
    if (!当前) return
    await 执行('save', async () => { await api.存compose(当前.name, 草稿); 设compose(草稿); 设编辑中(false); 设变更预览打开(false); await 刷新() }, 'compose 已保存')
  }

  async function 新建() {
    if (!新名.trim()) return
    const name = 新名.trim()
    await 执行('new', async () => {
      await api.创建项目(name, 新内容)
      设新建中(false); 设新名('')
      const 新列表 = await api.项目列表()
      设列表(新列表)
      const i = 新列表.findIndex(p => p.name === name)
      if (i >= 0) 设选中(i)
    }, '项目已创建')
  }

  async function 同步Git(name: string) {
    if (!window.confirm('从记录的 Git 仓库拉取最新 compose 并覆盖当前内容?当前内容会先存入配置历史。')) return
    const 成功 = await 执行('sync', async () => {
      const r = await api.同步Git(name)
      设消息(r.message + '(' + r.file + ')')
      await 刷新()
      设compose((await api.读compose(name)).compose)
    })
    return 成功
  }

  async function 删除(name: string) {
    if (!window.confirm(`确定删除项目「${name}」的 compose 文件吗?目录里的其他文件会保留。`)) return
    await 执行('del', async () => { await api.删除项目(name); 设选中(0); await 刷新() }, '项目已删除')
  }

  async function 打开日志(项目: string) {
    设日志弹窗({ 项目, 内容: '', 载入中: true })
    try {
      const r = await api.项目日志(项目, 300)
      设日志弹窗({ 项目, 内容: r.logs || '(没有日志输出,项目可能还没启动过)', 载入中: false })
    } catch (e) {
      设日志弹窗({ 项目, 内容: '读取失败:' + (e as Error).message, 载入中: false })
    }
  }

  async function 打开历史(项目: string) {
    设历史弹窗({ 项目, 列表: [] })
    try {
      const l = await api.配置历史(项目)
      设历史弹窗({ 项目, 列表: l })
    } catch (e) {
      设历史弹窗({ 项目, 列表: [], 预览: { id: 0, content: '读取失败:' + (e as Error).message } })
    }
  }

  return <>
    {AI生成打开 && <编排AI生成弹窗 当前compose={草稿} 关闭={() => 设AI生成打开(false)}
      采用={(内容) => { 设草稿(内容); 设预检结果(null) }} />}
    {变更预览打开 && 当前 && <编排变更预览弹窗 原名={当前.name} before={compose} after={草稿}
      关闭={() => 设变更预览打开(false)} 确认保存={() => void 确认保存()} />}
    <提示条 错误={错误} 消息={消息} />

    {新建中 && <div className="toolbar" style={{ marginBottom: 10 }}>
      <div className="toolbar-row">
        <input className="input" style={{ maxWidth: 220 }} value={新名} onChange={e => 设新名(e.target.value)} placeholder="项目名称(文件夹名)" />
        <div className="spacer" />
        <button className="btn" onClick={() => 设新建中(false)}>取消</button>
        <button className="btn btn-primary" onClick={新建}>创建</button>
      </div>
      <div className="toolbar-row">
        <textarea className="compose-input" value={新内容} onChange={e => 设新内容(e.target.value)} spellCheck={false} />
      </div>
    </div>}

    {导入弹窗 && <表单弹窗 标题="从 Git 导入项目" 提交文案="克隆并导入" 提交中={提交中}
      字段={[
        { 键: 'url', 标签: '仓库地址', 占位: 'https://github.com/user/repo.git', 必填: true },
        { 键: 'branch', 标签: '分支', 占位: '默认分支', 提示: '留空使用仓库默认分支' },
        { 键: 'name', 标签: '项目名称', 占位: '留空取仓库名' },
        { 键: 'subdir', 标签: '子目录', 占位: '例如 deploy/', 提示: 'compose 不在仓库根目录时填写' },
      ]}
      on取消={() => 设导入弹窗(false)}
      on提交={async 值 => {
        设提交中(true)
        const 成功 = await 执行('import', async () => {
          const r = await api.导入项目({ url: 值.url.trim(), branch: 值.branch.trim(), name: 值.name.trim(), subdir: 值.subdir.trim() })
          设消息(`${r.message}:${r.name}(${r.file})。${r.docs}`)
          await 刷新()
        }, '')
        设提交中(false)
        if (成功) 设导入弹窗(false)
      }} />}

    {备注弹窗 && <表单弹窗 标题={`编辑备注 · ${备注弹窗.项目}`} 提交文案="保存" 提交中={提交中}
      字段={[{ 键: 'remark', 标签: '备注', 默认: 备注弹窗.值, 占位: '例如 家庭网盘,端口 8080', 多行: true }]}
      on取消={() => 设备注弹窗(null)}
      on提交={async 值 => {
        设提交中(true)
        const 成功 = await 执行('remark', async () => { await api.存备注(备注弹窗.项目, 值.remark); await 刷新() }, '备注已保存')
        设提交中(false)
        if (成功) 设备注弹窗(null)
      }} />}

    {日志弹窗 && <div className="modal-mask" onClick={() => 设日志弹窗(null)}>
      <div className="modal" style={{ width: 'min(860px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="项目日志">
        <div className="modal-head">
          <h3 className="modal-title">项目日志 · {日志弹窗.项目}</h3>
          <button className="icon-btn" onClick={() => 设日志弹窗(null)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          <pre className="compose-view" style={{ maxHeight: '55vh', margin: 0 }}>{日志弹窗.载入中 ? '读取中…' : 日志弹窗.内容}</pre>
        </div>
        <div className="modal-foot">
          <button className="btn" onClick={() => 打开日志(日志弹窗.项目)}>刷新</button>
          <button className="btn btn-primary" onClick={() => 设日志弹窗(null)}>关闭</button>
        </div>
      </div>
    </div>}

    {历史弹窗 && <div className="modal-mask" onClick={() => 设历史弹窗(null)}>
      <div className="modal" style={{ width: 'min(860px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="配置历史">
        <div className="modal-head">
          <h3 className="modal-title">配置历史 · {历史弹窗.项目}</h3>
          <button className="icon-btn" onClick={() => 设历史弹窗(null)} title="关闭">✕</button>
        </div>
        <div className="modal-body">
          {历史弹窗.列表.length === 0 && !历史弹窗.预览 && <div className="palette-empty">还没有历史版本,保存一次 compose 后会自动生成</div>}
          {历史弹窗.列表.map(s => <div key={s.id} className="history-row">
            <span className="history-time">{时间(s.createdAt)}</span>
            <span className="mono-nowrap" style={{ color: 'var(--ink-4)', fontSize: '.72rem' }}>{s.hash}</span>
            <span style={{ color: 'var(--ink-4)', fontSize: '.72rem' }}>{s.size} B</span>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
              <button className="btn" onClick={async () => {
                const d = await api.历史详情(历史弹窗.项目, s.id)
                设历史弹窗({ ...历史弹窗, 预览: { id: s.id, content: d.content } })
              }}>查看</button>
              <button className="btn btn-primary" onClick={async () => {
                if (!window.confirm('用这个版本覆盖当前 compose?当前内容会先自动存一份历史。')) return
                const r = await 执行('restore', async () => { await api.恢复历史(历史弹窗.项目, s.id); await 刷新() }, '已恢复')
                if (r) { 设compose((await api.读compose(历史弹窗.项目)).compose); 设历史弹窗(null) }
              }}>恢复</button>
            </div>
          </div>)}
          {历史弹窗.预览 && <>
            <div className="form-label" style={{ marginTop: 8 }}>版本 #{历史弹窗.预览.id} 内容</div>
            <pre className="compose-view" style={{ maxHeight: '38vh', margin: 0 }}>{历史弹窗.预览.content}</pre>
          </>}
        </div>
        <div className="modal-foot">
          <button className="btn btn-primary" onClick={() => 设历史弹窗(null)}>关闭</button>
        </div>
      </div>
    </div>}

    <资源页 选中={选中} on选中={设选中} 配置={{
      统计: [
        { 图标名: 'Compose', 值: 行.length, 标签: '项目总数', 提示: `${行.length} 个匹配`, 色调: 'green' },
        { 图标名: '播放', 值: 运行中, 标签: '运行中', 提示: `${运行中}/${总服务} 服务`, 色调: 'green' },
        { 图标名: '警告圆', 值: 部分, 标签: '不健康', 提示: '需要关注', 色调: 'orange' },
        { 图标名: '方形', 值: 停止, 标签: '已停止', 提示: '可启动或清理', 色调: 'gray' },
        { 图标名: '刷新', 值: 0, 标签: '可更新', 提示: '镜像标签变化', 色调: 'blue' },
      ],
      统计列数: 5,
      单行工具栏: true,
      搜索占位: '搜索项目或容器名称...',
      排序: '默认排序',
      排序选项: ['默认排序', '按名称', '按容器数量', '按项目路径', '按服务'],
      on刷新: 刷新,
      分组: [{ 项: [
        { 标签: '全部', 数量: 行.length }, { 标签: '运行中', 数量: 运行中 },
        { 标签: '其它', 数量: 部分 }, { 标签: '已停止', 数量: 停止 },
      ] }],
      右侧: <button className="btn" onClick={() => 设导入弹窗(true)}>
        <图标 名="文件" 尺寸={14} />Git 导入
      </button>,
      主按钮: { 标签: '新建项目', 图标: '加号', 点击: () => 设新建中(true) },
      列: [
        { 键: '名', 标题: '名称', 排序: true, 宽: '230px', 渲染: r => <名称单元格 图标名="Compose" 名称={r.name} 副标题={`${r.services} 个服务`} /> },
        { 键: '备注', 标题: '备注', 排序: true, 宽: '150px', 渲染: r => 备注表[r.name]
          ? <span className="mono-nowrap" title={备注表[r.name]}>{备注表[r.name]}</span>
          : <span style={{ color: 'var(--ink-4)' }}>-</span> },
        { 键: '更新', 标题: '更新', 排序: true, 宽: '80px', 渲染: () => <span>-</span> },
        { 键: '容器数', 标题: '容器数量', 排序: true, 宽: '90px', 渲染: r => <span>{r.containers}</span> },
        { 键: '资源', 标题: '资源', 宽: '150px', 渲染: () => <div className="res-cell">
          <span className="res-pill"><b>CPU</b>-</span><span className="res-pill"><b>MEM</b>-</span>
          <span className="res-pill"><b>NET</b>-</span><span className="res-pill"><b>I/O</b>-</span>
        </div> },
        { 键: '路径', 标题: '项目路径', 排序: true, 渲染: r => <span className="mono-nowrap" title={r.composeFile}>{相对路径(r.root, r.name)}</span> },
      ],
      行,
      空文本: '项目目录下没有找到 compose',
      空说明: '把每个项目放进根目录下的独立文件夹,并放一份 compose.yaml',
      详情: (r) => <详情面板
        标题={r.name}
        副标题={相对路径(r.root, r.name)}
        图标名="Compose"
        按钮={[
          { 标签: 编辑中 ? '取消编辑' : '编辑 compose', 图标名: '编辑', 样式: 'blue', 点击: () => { if (编辑中) { 设编辑中(false) } else { 设草稿(compose); 设编辑中(true) } } },
          { 标签: '编辑备注', 图标名: '文件', 样式: 'blue', 点击: () => 设备注弹窗({ 项目: r.name, 值: 备注表[r.name] || '' }) },
          { 标签: '容器详情', 图标名: '容器', 样式: 'blue', 点击: () => { location.href = '/containers' } },
          { 标签: '项目日志', 图标名: '日志', 样式: 'blue', 点击: () => void 打开日志(r.name) },
          { 标签: '配置历史', 图标名: '时钟', 样式: 'blue', 点击: () => void 打开历史(r.name) },
          ...(有Git来源 ? [{ 标签: 'Git 同步', 图标名: '刷新', 样式: 'blue' as const, 点击: () => void 同步Git(r.name) }] : []),
          { 标签: '删除', 图标名: '删除', 样式: 'danger', 点击: () => 删除(r.name) },
          { 标签: '停止', 图标名: '方形', 样式: 'danger', 点击: () => 操作('stop') },
        ]}
        小卡={[
          { 标签: '服务', 值: `${r.services}/${r.services}` },
          { 标签: '已运行时间', 值: r.status === '运行中' ? '运行中' : '-' },
          { 标签: '端口', 值: String(r.containers) },
          { 标签: '可更新', 值: '0' },
        ]}
        信息卡={[{ 标题: '容器运行时间', 行: [{ 键: r.name, 值: r.status }] }]}
        额外={<div className="logs-card">
          <div className="logs-head"><图标 名="文件" 尺寸={13} />COMPOSE 内容
            {编辑中 && <span className="logs-live" style={{ color: 'var(--orange-600)' }}>编辑中</span>}
            {!编辑中 && <span className="logs-live"><span className="dot" />已同步</span>}
          </div>
          {编辑中
            ? <div style={{ padding: 10 }}>
              <textarea className="compose-input" style={{ minHeight: 160 }} value={草稿} onChange={e => 设草稿(e.target.value)} spellCheck={false} />
              <div style={{ display: 'flex', gap: 8, marginTop: 8, justifyContent: 'flex-end' }}>
                <button className="btn" onClick={() => 设编辑中(false)}>取消</button>
                <button className="btn" onClick={() => 设AI生成打开(true)}>
                  <图标 名="火箭" 尺寸={13} />AI 生成 / 模板
                </button>
                <button className="btn" disabled={预检中} onClick={() => void 预检()}>
                  {预检中 ? '预检中…' : '预检'}
                </button>
                <button className="btn btn-primary" onClick={保存}>保存</button>
              </div>
              {预检结果 && <div style={{ marginTop: 8, padding: 10, borderRadius: 8, background: 'var(--bg-soft)' }}>
                <span className={`chip ${预检结果.valid ? 'chip-green' : 'chip-red'}`}>{预检结果.summary}</span>
                <div style={{ fontSize: '.72rem', color: 'var(--ink-2)', marginTop: 6 }}>
                  {预检结果.services} 个服务 · {预检结果.images.length} 个镜像 · {预检结果.ports.length} 个端口映射
                </div>
                {预检结果.issues.map((it, i) => <div key={i} style={{ fontSize: '.72rem', marginTop: 4,
                  color: it.level === 'error' ? 'var(--red-500)' : it.level === 'warning' ? 'var(--orange-600)' : 'var(--ink-2)' }}>
                  {it.level === 'error' ? '✗' : it.level === 'warning' ? '⚠' : 'ℹ'} {it.message}
                </div>)}
              </div>}
            </div>
            : <pre className="compose-view" style={{ border: 0, borderRadius: 0, maxHeight: 200 }}>{compose || '# 读取中…'}</pre>}
        </div>}
      />,
    }} />
  </>
}