import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 总览 as 总览类型, 健康 } from '../types'
import { 卡片, 加载中, 错误提示, 格式化大小 } from '../components'

export function 总览页() {
  const [数据, 设数据] = useState<总览类型 | null>(null)
  const [健康状态, 设健康] = useState<健康 | null>(null)
  const [错误, 设错误] = useState('')

  useEffect(() => {
    Promise.all([api.总览(), api.健康()])
      .then(([o, h]) => { 设数据(o); 设健康(h) })
      .catch(e => 设错误(e.message))
  }, [])

  if (错误) return <错误提示 文本={错误} />
  if (!数据) return <加载中 />

  const 指标 = [
    { 标签: '容器总数', 值: 数据.containers, 提示: '全部容器' },
    { 标签: '运行中', 值: 数据.running, 提示: '正在运行' },
    { 标签: '已停止', 值: 数据.stopped, 提示: '包含暂停' },
    { 标签: '镜像数量', 值: 数据.images, 提示: '本地镜像' },
  ]

  return <>
    <div className="stat-grid">
      {指标.map(m => <div className="stat" key={m.标签}>
        <div className="stat-label">{m.标签}</div>
        <div className="stat-value">{m.值}</div>
        <div className="stat-hint">{m.提示}</div>
      </div>)}
    </div>
    <卡片 标题="引擎信息">
      <dl className="kv">
        <dt>连接状态</dt><dd>{健康状态?.ok ? '✓ 已连接' : '✗ 未连接'}</dd>
        <dt>引擎版本</dt><dd>{数据.engineVersion}</dd>
        <dt>操作系统</dt><dd>{数据.operatingSystem || 数据.os}</dd>
        <dt>架构</dt><dd>{数据.arch}</dd>
        <dt>存储驱动</dt><dd>{数据.driver}</dd>
        <dt>处理器</dt><dd>{数据.cpus} 核</dd>
        <dt>内存</dt><dd>{格式化大小(数据.memory)}</dd>
      </dl>
    </卡片>
  </>
}
