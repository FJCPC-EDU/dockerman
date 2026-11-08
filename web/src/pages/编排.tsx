import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 编排项目 } from '../types'
import { 资源页 } from '../资源页'
import { 名称单元格, 详情面板 } from '../ui'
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
  const [错误, 设错误] = useState('')
  const [消息, 设消息] = useState('')
  const [选中, 设选中] = useState<string | null>(null)
  const [compose, 设compose] = useState('')
  const [编辑中, 设编辑中] = useState(false)
  const [草稿, 设草稿] = useState('')
  const [新建中, 设新建中] = useState(false)
  const [新名, 设新名] = useState('')
  const [新内容, 设新内容] = useState(示例)

  const 刷新 = () => api.项目列表()
    .then(l => { 设列表(l); if (!选中 && l.length) 设选中(l[0].name) })
    .catch(e => 设错误(e.message))
  useEffect(() => { 刷新() }, [])

  useEffect(() => {
    if (!选中) { 设compose(''); return }
    api.读compose(选中).then(r => 设compose(r.compose)).catch(e => 设compose('# 读取失败: ' + e.message))
  }, [选中])

  const 行 = 列表 ?? []
  const 运行中 = 行.filter(r => r.status === '运行中').length
  const 部分 = 行.filter(r => r.status === '部分运行').length
  const 停止 = 行.filter(r => r.status === '已停止' || r.status === '未部署').length

  async function 操作(action: 'start' | 'stop' | 'restart') {
    if (!选中) return
    设错误(''); 设消息('')
    try { await api.项目操作(选中, action); 设消息(`项目「${选中}」${action === 'start' ? '已启动' : action === 'stop' ? '已停止' : '已重启'}`); await 刷新() }
    catch (e) { 设错误((e as Error).message) }
  }

  async function 保存() {
    if (!选中) return
    设错误(''); 设消息('')
    try { await api.存compose(选中, 草稿); 设compose(草稿); 设编辑中(false); 设消息('compose 已保存'); await 刷新() }
    catch (e) { 设错误((e as Error).message) }
  }

  async function 新建() {
    if (!新名.trim()) { 设错误('请填写项目名称'); return }
    设错误(''); 设消息('')
    try { await api.创建项目(新名.trim(), 新内容); 设消息('项目已创建'); 设新建中(false); 设新名(''); await 刷新() }
    catch (e) { 设错误((e as Error).message) }
  }

  async function 删除(name: string) {
    if (!window.confirm(`确定删除项目「${name}」的 compose 文件吗?目录里的其他文件会保留。`)) return
    try { await api.删除项目(name); 设消息('项目已删除'); 设选中(null); await 刷新() }
    catch (e) { 设错误((e as Error).message) }
  }

  return <>
    {错误 && <div className="notice err" style={{ marginBottom: 10 }}>⚠ {错误}</div>}
    {消息 && <div className="notice ok" style={{ marginBottom: 10 }}>✓ {消息}</div>}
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

    <资源页 选中={Math.max(0, 行.findIndex(r => r.name === 选中))} on选中={i => 设选中(行[i]?.name ?? null)} 配置={{
      统计: [
        { 图标名: 'Compose', 值: 行.length, 标签: '项目总数', 提示: `${行.length} 个匹配`, 色调: 'green' },
        { 图标名: '播放', 值: 运行中, 标签: '运行中', 提示: '全部容器在跑', 色调: 'green' },
        { 图标名: '警告圆', 值: 部分, 标签: '部分运行', 提示: '需要关注', 色调: 'orange' },
        { 图标名: '方形', 值: 停止, 标签: '未运行', 提示: '可启动或清理', 色调: 'gray' },
      ],
      统计列数: 4,
      单行工具栏: true,
      搜索占位: '搜索项目或容器名称...',
      排序: '默认排序',
      分组: [{ 项: [{ 标签: '全部', 数量: 行.length }, { 标签: '运行中', 数量: 运行中 }, { 标签: '其它', 数量: 部分 }, { 标签: '已停止', 数量: 停止 }] }],
      右侧: <button className="btn"><图标 名="文件" 尺寸={14} />Git 导入</button>,
      主按钮: { 标签: '新建项目', 图标: '加号', 点击: () => 设新建中(true) },
      列: [
        { 键: '名', 标题: '名称', 排序: true, 宽: '250px', 渲染: r => <名称单元格 图标名="Compose" 名称={r.name} 副标题={`${r.services} 个服务 · ${r.containers} 容器`} /> },
        { 键: '更新', 标题: '更新', 排序: true, 宽: '90px', 渲染: () => <span>-</span> },
        { 键: '容器数', 标题: '容器数量', 排序: true, 宽: '100px', 渲染: r => <span>{r.containers}</span> },
        { 键: '状态', 标题: '运行状态', 排序: true, 宽: '120px', 渲染: r => <span className="status-inline"><span className={`dot ${r.status === '运行中' ? '' : r.status === '部分运行' ? 'orange' : 'gray'}`} />{r.status}</span> },
        { 键: '资源', 标题: '资源', 宽: '150px', 渲染: () => <div className="res-cell">
          <span className="res-pill"><b>CPU</b>-</span><span className="res-pill"><b>MEM</b>-</span>
          <span className="res-pill"><b>NET</b>-</span><span className="res-pill"><b>I/O</b>-</span>
        </div> },
        { 键: '路径', 标题: '项目路径', 排序: true, 宽: '190px', 渲染: r => <span className="mono-nowrap" title={r.composeFile}>{相对路径(r.root, r.name)}</span> },
        { 键: '操作', 标题: '操作', 宽: '110px', 渲染: r => <div className="row-actions">
          <button className="icon-btn is-green" title="启动" onClick={e => { e.stopPropagation(); 设选中(r.name); setTimeout(() => 操作('start'), 0) }}><图标 名="播放" 尺寸={13} /></button>
          <button className="icon-btn is-red" title="删除" onClick={e => { e.stopPropagation(); 删除(r.name) }}><图标 名="删除" 尺寸={13} /></button>
        </div> },
      ],
      行,
      空文本: '项目目录下没有找到 compose',
      空说明: '把每个项目放进根目录下的独立文件夹,并放一份 compose.yaml',
      详情: (r) => <详情面板
        标题={r.name}
        副标题={相对路径(r.root, r.name)}
        图标名="Compose"
        按钮={[
          { 标签: '启动', 图标名: '播放', 样式: 'soft', 点击: () => 操作('start') },
          { 标签: '停止', 图标名: '方形', 样式: 'danger', 点击: () => 操作('stop') },
          { 标签: '重启', 图标名: '重放', 样式: 'warn', 点击: () => 操作('restart') },
          { 标签: 编辑中 ? '取消' : '编辑', 图标名: '编辑', 样式: 'blue', 点击: () => { if (编辑中) { 设编辑中(false) } else { 设草稿(compose); 设编辑中(true) } } },
        ]}
        小卡={[
          { 标签: '服务', 值: String(r.services) }, { 标签: '容器', 值: `${r.running}/${r.containers}` },
          { 标签: '状态', 值: r.status }, { 标签: '更新', 值: new Date(r.updatedAt).toLocaleString('zh-CN', { hour12: false }) },
        ]}
        信息卡={[{ 标题: '文件', 行: [{ 键: 'FILE', 值: r.composeFile.split(/[\\/]/).pop() || 'compose.yaml' }, { 键: 'ROOT', 值: r.root.split(/[\\/]/).filter(Boolean).pop() || r.root }] }]}
        额外={<div className="logs-card">
          <div className="logs-head"><图标 名="文件" 尺寸={13} />compose 内容
            {编辑中 && <span className="logs-live" style={{ color: 'var(--orange-600)' }}>编辑中</span>}
          </div>
          {编辑中
            ? <div style={{ padding: 10 }}>
              <textarea className="compose-input" style={{ minHeight: 160 }} value={草稿} onChange={e => 设草稿(e.target.value)} spellCheck={false} />
              <div style={{ display: 'flex', gap: 8, marginTop: 8, justifyContent: 'flex-end' }}>
                <button className="btn" onClick={() => 设编辑中(false)}>取消</button>
                <button className="btn btn-primary" onClick={保存}>保存</button>
              </div>
            </div>
            : <pre className="compose-view" style={{ border: 0, borderRadius: 0, maxHeight: 220 }}>{compose || '# 读取中…'}</pre>}
        </div>}
      />,
    }} />
  </>
}