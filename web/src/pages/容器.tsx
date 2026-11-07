import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 容器 } from '../types'
import { 资源页 } from '../资源页'
import { 名称单元格, 状态文字, 操作按钮组, 详情面板 } from '../ui'

export function 容器页() {
  const [实时, 设实时] = useState<容器[] | null>(null)
  useEffect(() => { api.容器列表().then(设实时).catch(() => {}) }, [])

  const 行 = 实时 && 实时.length > 0
    ? 实时.map(c => ({
        名: (c.Names?.[0] || '').replace(/^\//, '') || c.Id.slice(0, 12),
        短ID: c.Id.slice(0, 12),
        镜像: c.Image,
        状态: c.State === 'running' ? '运行中' : c.State === 'paused' ? '已暂停' : '已停止',
        资源: '-',
        端口: c.Ports?.[0] ? `${c.Ports[0].PublicPort}:${c.Ports[0].PrivatePort}` : '-',
      }))
    : 演示行

  const 运行 = 行.filter(r => r.状态 === '运行中').length
  const 停 = 行.length - 运行

  return <资源页 配置={{
    统计: [
      { 图标名: '容器', 值: 行.length, 标签: '容器总数', 提示: `${行.length} 个匹配`, 色调: 'green' },
      { 图标名: '活动', 值: 运行, 标签: '运行中', 提示: '实时采样', 色调: 'green' },
      { 图标名: '警告圆', 值: 1, 标签: '不健康', 提示: '需要关注', 色调: 'orange' },
      { 图标名: '方形', 值: 停, 标签: '已停止', 提示: '可清理', 色调: 'gray' },
      { 图标名: '端口', 值: 行.filter(r => r.端口 !== '-').length, 标签: '公开端口', 提示: '宿主机映射', 色调: 'blue' },
    ],
    统计列数: 5,
    单行工具栏: true,
    搜索占位: '搜索容器名称或镜像...',
    排序: '默认排序',
    分组: [{ 项: [
      { 标签: '全部', 数量: 行.length }, { 标签: '运行中', 数量: 运行 },
      { 标签: '其它', 数量: 1 }, { 标签: '已停止', 数量: 停 },
    ] }],
    主按钮: { 标签: '新建容器', 图标: '加号' },
    列: [
      { 键: '名', 标题: '名称', 排序: true, 宽: '230px', 渲染: r => <名称单元格 图标名="容器" 名称={r.名} 副标题={r.短ID} /> },
      { 键: '镜像', 标题: '镜像', 排序: true, 宽: '210px', 渲染: r => <span className="mono">{r.镜像}</span> },
      { 键: '状态', 标题: '状态', 排序: true, 宽: '120px', 渲染: r => <状态文字 文本={r.状态} 色调={r.状态 === '运行中' ? 'green' : 'gray'} /> },
      { 键: '资源', 标题: '资源', 宽: '80px', 渲染: r => <span>{r.资源}</span> },
      { 键: '端口', 标题: '端口', 宽: '120px', 渲染: r => <span className="mono-link">{r.端口}</span> },
      { 键: '操作', 标题: '操作', 宽: '110px', 渲染: () => <操作按钮组 项={[
        { 图标名: '停止', 色调: 'red', 标题: '停止' }, { 图标名: '重放', 色调: 'green', 标题: '重启' },
      ]} /> },
    ],
    行,
    详情: (r) => <详情面板
      标题={r.名}
      副标题={r.镜像}
      图标名="容器"
      按钮={[
        { 标签: '停止', 图标名: '停止', 样式: 'danger' }, { 标签: '重启', 图标名: '重放', 样式: 'warn' },
        { 标签: 'Logs', 图标名: '日志', 样式: 'blue' }, { 标签: '终端', 图标名: '终端', 样式: 'blue' },
      ]}
      小卡={[{ 标签: '公开端口', 值: '1' }, { 标签: '已运行时间', 值: '1天11小时' }]}
      信息卡={[{ 标题: '端口 / 资源', 行: [
        { 键: 'PORT', 值: r.端口 }, { 键: 'CPU', 值: '-' }, { 键: 'MEM', 值: '-' },
      ] }]}
      日志={{ 标题: '容器日志', 实时: true, 行: [
        { 谁: r.名.slice(0, 8), 时间: '09:29:10', 内容: 'server clients and configuration updated: 4 clients' },
        { 谁: r.名.slice(0, 8), 时间: '09:29:12', 内容: 'interactions API keys + 0 Gemini API keys' },
      ] }}
    />,
  }} />
}

const 演示行 = [
  { 名: 'cli-proxy-api', 短ID: '47754c7abc32', 镜像: 'eceasy/cli-proxy-api:latest', 状态: '运行中', 资源: '-', 端口: '8317:8317' },
  { 名: 'cookiecloud-app', 短ID: 'f13be0ea69ee', 镜像: 'easychen/cookiecloud:latest', 状态: '运行中', 资源: '-', 端口: '8088:8088' },
  { 名: 'cpa-manager-plus', 短ID: '2412781bb618', 镜像: 'seakee/cpa-manager-plus:latest', 状态: '运行中', 资源: '-', 端口: '18317:18317' },
  { 名: 'daidai-panel', 短ID: 'a4bee46487e7', 镜像: 'linzixuanzz/daidai-panel:latest', 状态: '运行中', 资源: '-', 端口: '5700:5700' },
  { 名: 'dockerman', 短ID: '0267749afb5d', 镜像: 'ghcr.io/wjma-git/dockerman:latest', 状态: '运行中', 资源: '-', 端口: '8081:8080' },
  { 名: 'stars-manager', 短ID: '9ed1009e782a', 镜像: 'ghcr.io/示例/stars-manager:latest', 状态: '运行中', 资源: '-', 端口: '3000:3000' },
  { 名: 'heart-rate-relay', 短ID: 'a57e39b95d6b', 镜像: 'mawjgit/heart-rate-share:latest', 状态: '运行中', 资源: '-', 端口: '8765:8765' },
  { 名: 'litepan', 短ID: '4d121a5b9b7c', 镜像: 'ponphil/litepan:beta', 状态: '运行中', 资源: '-', 端口: '5211:5211' },
  { 名: 'sun-panel', 短ID: 'a0e25f0b9252', 镜像: 'hslr/sun-panel:beta', 状态: '运行中', 资源: '-', 端口: '3002:3002' },
]