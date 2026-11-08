import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 镜像, 拉取进度 } from '../types'
import { 资源页 } from '../资源页'
import { 名称单元格, 状态文字, 操作按钮组, 详情面板, 用操作, 提示条 } from '../ui'
import { 图标 } from '../icons'

type 行 = { 名: string; 标签: string; 短ID: string; 状态: string; 更新: string; 大小: string; 时间: string; 完整ID: string }

const 演示行: 行[] = [
  { 名: 'ghcr.io/示例/panel', 标签: 'latest', 短ID: '368259bc3805', 状态: '使用中', 更新: '-', 大小: '85.51 MB', 时间: '2026-11-07 17:33', 完整ID: '' },
  { 名: 'ghcr.io/wjma-git/dockerman', 标签: 'latest', 短ID: 'eaf3f99c98b8', 状态: '使用中', 更新: '-', 大小: '100.44 MB', 时间: '2026-11-07 15:03', 完整ID: '' },
  { 名: '<none>', 标签: '', 短ID: '94c9500382ef', 状态: '未使用', 更新: '-', 大小: '85.42 MB', 时间: '2026-11-07 06:48', 完整ID: '' },
  { 名: 'mawjgit/heart-rate-share', 标签: 'latest', 短ID: '11f459a77f91', 状态: '使用中', 更新: '-', 大小: '42.1 MB', 时间: '2026-11-05 18:35', 完整ID: '' },
]

function 格式化(b: number): string {
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`
  return `${(b / 1024 ** 3).toFixed(2)} GB`
}

export function 镜像页() {
  const [实时, 设实时] = useState<镜像[] | null>(null)
  const [选中, 设选中] = useState(0)
  const { 错误, 消息, 执行 } = 用操作()

  const [拉取弹窗, 设拉取弹窗] = useState(false)
  const [镜像名, 设镜像名] = useState('mawjgit/heart-rate-share:latest')
  const [进度, 设进度] = useState<string[]>([])
  const [拉取中, 设拉取中] = useState(false)

  const [标签弹窗, 设标签弹窗] = useState(false)
  const [仓库, 设仓库] = useState('')
  const [标签值, 设标签值] = useState('latest')

  const 刷新 = () => api.镜像列表().then(设实时).catch(e => 执行('load', () => Promise.reject(e)))
  useEffect(() => { 刷新() }, [])

  const 行: 行[] = 实时 && 实时.length > 0
    ? 实时.map(i => {
        const tag = i.RepoTags?.[0] || '<none>:<none>'
        const [名, 标签] = tag === '<none>:<none>' ? ['<none>', ''] : tag.split(':')
        return {
          名, 标签: 标签 || '', 短ID: i.Id.replace('sha256:', '').slice(0, 12),
          完整ID: i.Id, 状态: i.Containers > 0 ? '使用中' : '未使用', 更新: '-',
          大小: 格式化(i.Size),
          时间: new Date(i.Created * 1000).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-'),
        }
      })
    : 演示行

  const 使用中 = 行.filter(r => r.状态 === '使用中').length
  const 总占用 = 行.reduce((a, r) => a + (parseFloat(r.大小) || 0) * (r.大小.includes('GB') ? 1024 ** 3 : 1024 ** 2), 0)

  async function 拉取() {
    if (!镜像名.trim()) return
    设拉取中(true); 设进度([])
    try {
      await api.拉取镜像(镜像名.trim(), (p: 拉取进度) => {
        const line = [p.status, p.id, p.progress].filter(Boolean).join(' · ')
        if (line) 设进度(prev => [...prev.slice(-200), line])
      })
      设进度(prev => [...prev, '✓ 拉取完成'])
      await 刷新()
    } catch (e) {
      设进度(prev => [...prev, '✗ ' + (e as Error).message])
    } finally { 设拉取中(false) }
  }

  function 删除(目标: 行) {
    if (!目标.完整ID) { void 执行('del', () => Promise.reject(new Error('演示数据不可删除,请连接真实 Docker 引擎'))); return }
    if (!window.confirm(`确定删除镜像「${目标.名}:${目标.标签}」吗?此操作不可撤销。`)) return
    void 执行('del', async () => { await api.删除镜像(目标.完整ID, true); await 刷新() }, '镜像已删除')
  }

  async function 提交标签(目标: 行) {
    if (!目标.完整ID) { void 执行('tag', () => Promise.reject(new Error('演示数据不可打标签'))); return }
    if (!仓库.trim()) return
    await 执行('tag', async () => {
      await api.打标签(目标.完整ID, 仓库.trim(), 标签值.trim() || 'latest')
      await 刷新()
    }, '标签已添加')
    设标签弹窗(false); 设仓库(''); 设标签值('latest')
  }

  async function 查看详情(目标: 行) {
    if (!目标.完整ID) return
    await 执行('inspect', async () => {
      const 详情 = await api.镜像详情(目标.完整ID)
      window.alert(JSON.stringify(详情, null, 2).slice(0, 4000))
    })
  }

  return <>
    <提示条 错误={错误} 消息={消息} />

    {拉取弹窗 && <div className="toolbar" style={{ marginBottom: 10 }}>
      <div className="toolbar-row">
        <input className="input" style={{ flex: 1 }} value={镜像名} onChange={e => 设镜像名(e.target.value)} placeholder="镜像名,例如 mawjgit/heart-rate-share:latest" />
        <button className="btn" onClick={() => 设拉取弹窗(false)}>关闭</button>
        <button className="btn btn-primary" disabled={拉取中} onClick={拉取}>{拉取中 ? '拉取中…' : '开始拉取'}</button>
      </div>
      {进度.length > 0 && <pre className="compose-view" style={{ maxHeight: 160 }}>{进度.join('\n')}</pre>}
    </div>}

    {标签弹窗 && <div className="toolbar" style={{ marginBottom: 10 }}>
      <div className="toolbar-row">
        <input className="input" style={{ flex: 1 }} value={仓库} onChange={e => 设仓库(e.target.value)} placeholder="新仓库名,例如 myregistry/app" />
        <input className="input" style={{ maxWidth: 160 }} value={标签值} onChange={e => 设标签值(e.target.value)} placeholder="标签" />
        <button className="btn" onClick={() => 设标签弹窗(false)}>取消</button>
        <button className="btn btn-primary" onClick={() => 提交标签(行[选中])}>确定</button>
      </div>
    </div>}

    <资源页 选中={选中} on选中={设选中} 配置={{
      统计: [
        { 图标名: '镜像', 值: 行.length, 标签: '镜像总数', 提示: `${行.length} 个匹配`, 色调: 'green' },
        { 图标名: '容器', 值: 使用中, 标签: '使用中', 提示: '被容器引用', 色调: 'green' },
        { 图标名: '刷新', 值: 0, 标签: '可更新', 提示: '远端状态', 色调: 'gray' },
        { 图标名: '数据卷', 值: 格式化(总占用), 标签: '总占用', 提示: '本地镜像', 色调: 'blue' },
      ],
      筛选在第二行: true,
      搜索占位: '搜索镜像名称、标签、ID...',
      排序: '默认排序',
      排序选项: ['默认排序', '按名称', '按状态', '按大小', '按创建时间'],
      on刷新: 刷新,
      分组: [
        { 项: [{ 标签: '镜像列表' }, { 标签: '构建缓存' }], 当前: '镜像列表' },
        { 项: [{ 标签: '全部' }, { 标签: '可更新' }, { 标签: '不可更新' }] },
        { 项: [{ 标签: '全部' }, { 标签: '已使用' }, { 标签: '未使用' }] },
      ],
      右侧上: <button className="btn btn-warn" onClick={() => void 执行('check', () => Promise.resolve(), '已触发检测(需引擎支持)')}><图标 名="刷新" 尺寸={14} />检测更新</button>,
      主按钮: { 标签: '拉取镜像', 图标: '下载', 点击: () => 设拉取弹窗(true) },
      列: [
        { 键: '名', 标题: '名称', 排序: true, 宽: '270px', 渲染: r => <名称单元格 图标名="镜像" 名称={r.名} 副标题={r.短ID} 标签={r.标签 || undefined} 标签色="green" /> },
        { 键: '状态', 标题: '状态', 排序: true, 宽: '120px', 渲染: r => <状态文字 文本={r.状态} 色调={r.状态 === '使用中' ? 'green' : 'gray'} /> },
        { 键: '更新', 标题: '更新', 排序: true, 宽: '90px', 渲染: r => <span>{r.更新}</span> },
        { 键: '大小', 标题: '大小', 排序: true, 宽: '110px', 渲染: r => <span>{r.大小}</span> },
        { 键: '时间', 标题: '创建时间', 排序: true, 宽: '165px', 渲染: r => <span>{r.时间}</span> },
        { 键: '操作', 标题: '操作', 宽: '130px', 渲染: (r, i) => <操作按钮组 项={[
          { 图标名: '眼睛', 色调: 'blue', 标题: '详情', 点击: () => { 设选中(i); void 查看详情(r) } },
          { 图标名: '标签', 色调: 'green', 标题: '打标签', 点击: () => { 设选中(i); 设标签弹窗(true); 设仓库(r.名.split('/').pop() || ''); 设标签值(r.标签 || 'latest') } },
          { 图标名: '删除', 色调: 'red', 标题: '删除', 点击: () => { 设选中(i); 删除(r) } },
        ]} /> },
      ],
      行,
      详情: (r) => <详情面板
        标题={r.名}
        副标题={`${r.标签 || 'latest'} · ${r.短ID}`}
        图标名="镜像"
        按钮={[
          { 标签: '运行', 图标名: '播放', 样式: 'soft', 点击: () => { 设镜像名(`${r.名}:${r.标签 || 'latest'}`); 设拉取弹窗(true) } },
          { 标签: '查看详情', 图标名: '眼睛', 样式: 'blue', 点击: () => void 查看详情(r) },
          { 标签: '标签', 图标名: '标签', 样式: 'blue', 点击: () => { 设仓库(r.名.split('/').pop() || ''); 设标签值(r.标签 || 'latest'); 设标签弹窗(true) } },
          { 标签: '删除', 图标名: '删除', 样式: 'danger', 点击: () => 删除(r) },
        ]}
        小卡={[
          { 标签: '状态', 值: r.状态 }, { 标签: '更新', 值: r.更新 },
          { 标签: '大小', 值: r.大小 }, { 标签: '创建', 值: r.时间 },
        ]}
        信息卡={[{ 标题: '标签 / ID', 行: [{ 键: 'TAGS', 值: r.标签 || 'latest' }, { 键: 'ID', 值: r.短ID }] }]}
        关联={{ 标题: '关联容器', 计数: r.状态 === '使用中' ? 1 : 0, 项: r.状态 === '使用中' ? [{ 名称: r.名.split('/').pop() || '容器', 说明: `${r.短ID} · created` }] : [] }}
      />,
    }} />
  </>
}