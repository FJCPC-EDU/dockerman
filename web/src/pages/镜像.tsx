import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 镜像 } from '../types'
import { 资源页 } from '../资源页'
import { 名称单元格, 状态文字, 操作按钮组, 详情面板 } from '../ui'
import { 图标 } from '../icons'

export function 镜像页() {
  const [实时, 设实时] = useState<镜像[] | null>(null)
  useEffect(() => { api.镜像列表().then(设实时).catch(() => {}) }, [])

  const 行 = 实时 && 实时.length > 0
    ? 实时.map(i => ({
        名: (i.RepoTags?.[0] || '<none>').split(':')[0],
        标签: (i.RepoTags?.[0] || '').split(':')[1] || '',
        短ID: i.Id.replace('sha256:', '').slice(0, 12),
        状态: i.Containers > 0 ? '使用中' : '未使用',
        更新: '-',
        大小: 格式化(i.Size),
        时间: new Date(i.Created * 1000).toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-'),
      }))
    : 演示行

  const 使用中 = 行.filter(r => r.状态 === '使用中').length
  const 总占用 = 行.reduce((a, r) => a + 解析大小(r.大小), 0)

  return <资源页 配置={{
    统计: [
      { 图标名: '镜像', 值: 行.length, 标签: '镜像总数', 提示: `${行.length} 个匹配`, 色调: 'green' },
      { 图标名: '容器', 值: 使用中, 标签: '使用中', 提示: '被容器引用', 色调: 'green' },
      { 图标名: '刷新', 值: 0, 标签: '可更新', 提示: '远端状态', 色调: 'gray' },
      { 图标名: '数据卷', 值: 格式化(总占用), 标签: '总占用', 提示: '本地镜像', 色调: 'blue' },
    ],
    搜索占位: '搜索镜像名称、标签、ID...',
    排序: '默认排序',
    分组: [
      { 项: [{ 标签: '镜像列表' }, { 标签: '构建缓存' }], 当前: '镜像列表' },
      { 项: [{ 标签: '全部' }, { 标签: '可更新' }, { 标签: '不可更新' }] },
      { 项: [{ 标签: '全部' }, { 标签: '已使用' }, { 标签: '未使用' }] },
    ],
    右侧上: <button className="btn btn-warn"><图标 名="刷新" 尺寸={14} />检测更新</button>,
    主按钮: { 标签: '拉取镜像', 图标: '下载' },
    列: [
      { 键: '名', 标题: '名称', 排序: true, 宽: '270px', 渲染: r => <名称单元格 图标名="镜像" 名称={r.名} 副标题={r.短ID} 标签={r.标签 || undefined} 标签色="green" /> },
      { 键: '状态', 标题: '状态', 排序: true, 宽: '120px', 渲染: r => <状态文字 文本={r.状态} 色调={r.状态 === '使用中' ? 'green' : 'gray'} /> },
      { 键: '更新', 标题: '更新', 排序: true, 宽: '90px', 渲染: r => <span>{r.更新}</span> },
      { 键: '大小', 标题: '大小', 排序: true, 宽: '110px', 渲染: r => <span>{r.大小}</span> },
      { 键: '时间', 标题: '创建时间', 排序: true, 宽: '165px', 渲染: r => <span>{r.时间}</span> },
      { 键: '操作', 标题: '操作', 宽: '130px', 渲染: () => <操作按钮组 项={[
        { 图标名: '播放', 色调: 'green', 标题: '运行' }, { 图标名: '下载', 色调: 'green', 标题: '导出' },
        { 图标名: '更多竖', 色调: 'gray', 标题: '更多' },
      ]} /> },
    ],
    行,
    详情: (r) => <详情面板
      标题={r.名}
      副标题={r.标签 || 'latest'}
      图标名="镜像"
      按钮={[
        { 标签: '运行', 图标名: '播放', 样式: 'soft' }, { 标签: '查看详情', 图标名: '眼睛', 样式: 'blue' },
        { 标签: '标签', 图标名: '标签', 样式: 'blue' }, { 标签: '删除', 图标名: '删除', 样式: 'danger' },
      ]}
      小卡={[
        { 标签: '状态', 值: r.状态 }, { 标签: '更新', 值: r.更新 },
        { 标签: '大小', 值: r.大小 }, { 标签: '创建', 值: r.时间 },
      ]}
      信息卡={[{ 标题: '标签 / ID', 行: [
        { 键: 'TAGS', 值: r.标签 || 'latest' }, { 键: 'ID', 值: r.短ID },
      ] }]}
      关联={{ 标题: '关联容器', 计数: 1, 项: [{ 名称: r.名.split('/').pop() || '容器', 说明: `${r.短ID} · created` }] }}
    />,
  }} />
}

function 解析大小(s: string): number {
  const n = parseFloat(s)
  if (s.includes('GB')) return n * 1024 ** 3
  if (s.includes('MB')) return n * 1024 ** 2
  if (s.includes('KB')) return n * 1024
  return n
}

function 格式化(b: number): string {
  if (b < 1024 ** 2) return `${(b / 1024).toFixed(1)} KB`
  if (b < 1024 ** 3) return `${(b / 1024 ** 2).toFixed(1)} MB`
  return `${(b / 1024 ** 3).toFixed(2)} GB`
}

const 演示行 = [
  { 名: 'ghcr.io/示例/panel', 标签: 'latest', 短ID: '368259bc3805', 状态: '使用中', 更新: '-', 大小: '85.51 MB', 时间: '2026-11-07 17:33' },
  { 名: 'ghcr.io/wjma-git/dockerman', 标签: 'latest', 短ID: 'eaf3f99c98b8', 状态: '使用中', 更新: '-', 大小: '100.44 MB', 时间: '2026-11-07 15:03' },
  { 名: '<none>', 标签: '', 短ID: '94c9500382ef', 状态: '未使用', 更新: '-', 大小: '85.42 MB', 时间: '2026-11-07 06:48' },
  { 名: 'ghcr.nju.edu.cn/示例/worker', 标签: 'latest', 短ID: '8d4bfd92584f', 状态: '使用中', 更新: '-', 大小: '55.8 MB', 时间: '2026-11-06 16:00' },
  { 名: 'eceasy/cli-proxy-api', 标签: 'latest', 短ID: '8753317e0cfa', 状态: '使用中', 更新: '-', 大小: '192.49 MB', 时间: '2026-11-06 00:22' },
  { 名: 'dockerman-community', 标签: 'local', 短ID: 'de8b0af041a2', 状态: '使用中', 更新: '-', 大小: '124.09 MB', 时间: '2026-11-05 20:46' },
  { 名: 'mawjgit/heart-rate-share', 标签: 'latest', 短ID: '11f459a77f91', 状态: '使用中', 更新: '-', 大小: '42.1 MB', 时间: '2026-11-05 18:35' },
]