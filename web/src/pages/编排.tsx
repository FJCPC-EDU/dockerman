import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 编排项目 } from '../types'
import { 资源页 } from '../资源页'
import { 名称单元格, 详情面板, 用操作, 提示条 } from '../ui'
import { 图标 } from '../icons'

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

export function 编排页() {
  const [列表, 设列表] = useState<编排项目[] | null>(null)
  const [选中, 设选中] = useState(0)
  const [compose, 设compose] = useState('')
  const [编辑中, 设编辑中] = useState(false)
  const [草稿, 设草稿] = useState('')
  const [新建中, 设新建中] = useState(false)
  const [新名, 设新名] = useState('')
  const [新内容, 设新内容] = useState(示例)
  const { 错误, 消息, 执行 } = 用操作()

  const 刷新 = () => api.项目列表().then(设列表).catch(e => 执行('load', () => Promise.reject(e)))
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
    if (!当前) { 设compose(''); return }
    api.读compose(当前.name).then(r => 设compose(r.compose)).catch(e => 设compose('# 读取失败: ' + e.message))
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

  async function 保存() {
    if (!当前) return
    await 执行('save', async () => { await api.存compose(当前.name, 草稿); 设compose(草稿); 设编辑中(false); await 刷新() }, 'compose 已保存')
  }

  async function 新建() {
    if (!新名.trim()) return
    const name = 新名.trim()
    await 执行('new', async () => {
      await api.创建项目(name, 新内容)
      设新建中(false); 设新名('')
      const 新列表 = await api.项目列表()
      设列表(新列表)
      // 新建后自动选中该项目,避免详情面板停留在别的项目上
      const i = 新列表.findIndex(p => p.name === name)
      if (i >= 0) 设选中(i)
    }, '项目已创建')
  }


  async function 删除(name: string) {
    if (!window.confirm(`确定删除项目「${name}」的 compose 文件吗?目录里的其他文件会保留。`)) return
    await 执行('del', async () => { await api.删除项目(name); 设选中(0); await 刷新() }, '项目已删除')
  }

  return <>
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
      右侧: <button className="btn"><图标 名="文件" 尺寸={14} />Git 导入</button>,
      主按钮: { 标签: '新建项目', 图标: '加号', 点击: () => 设新建中(true) },
      列: [
        { 键: '名', 标题: '名称', 排序: true, 宽: '230px', 渲染: r => <名称单元格 图标名="Compose" 名称={r.name} 副标题={`${r.services} 个服务`} /> },
        { 键: '备注', 标题: '备注', 排序: true, 宽: '90px', 渲染: () => <span>-</span> },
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
          { 标签: 编辑中 ? '取消编辑' : '编辑备注', 图标名: '编辑', 样式: 'blue', 点击: () => { if (编辑中) { 设编辑中(false) } else { 设草稿(compose); 设编辑中(true) } } },
          { 标签: '容器详情', 图标名: '容器', 样式: 'blue', 点击: () => { location.href = '/containers' } },
          { 标签: '项目日志', 图标名: '日志', 样式: 'blue', 点击: () => document.querySelector('.compose-view')?.scrollIntoView({ block: 'nearest' }) },
          { 标签: '配置历史', 图标名: '时钟', 样式: 'blue', 点击: () => void 执行('hist', () => Promise.reject(new Error('配置历史需要引擎支持,当前仅保留最新 compose'))) },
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
          <div className="logs-head"><图标 名="文件" 尺寸={13} />COMPOSE 日志
            {编辑中 && <span className="logs-live" style={{ color: 'var(--orange-600)' }}>编辑中</span>}
            {!编辑中 && <span className="logs-live"><span className="dot" />实时</span>}
          </div>
          {编辑中
            ? <div style={{ padding: 10 }}>
              <textarea className="compose-input" style={{ minHeight: 160 }} value={草稿} onChange={e => 设草稿(e.target.value)} spellCheck={false} />
              <div style={{ display: 'flex', gap: 8, marginTop: 8, justifyContent: 'flex-end' }}>
                <button className="btn" onClick={() => 设编辑中(false)}>取消</button>
                <button className="btn btn-primary" onClick={保存}>保存</button>
              </div>
            </div>
            : <pre className="compose-view" style={{ border: 0, borderRadius: 0, maxHeight: 200 }}>{compose || '# 读取中…'}</pre>}
        </div>}
      />,
    }} />
  </>
}