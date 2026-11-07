import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 卷, 网络 } from '../types'
import { 卡片, 按钮, 空状态, 错误提示, 成功提示, 加载中, 徽章 } from '../components'

export function 卷页() {
  const [列表, 设列表] = useState<卷[] | null>(null)
  const [错误, 设错误] = useState(''); const [消息, 设消息] = useState('')
  const 刷新 = () => api.卷列表().then(设列表).catch(e => 设错误(e.message))
  useEffect(() => { 刷新() }, [])
  async function 删除(name: string) {
    if (!window.confirm(`确定删除卷「${name}」吗?卷内数据将永久丢失,此操作不可撤销。`)) return
    try { await api.删除卷(name); 设消息('卷已删除'); await 刷新() } catch (e) { 设错误((e as Error).message) }
  }
  return <>
    {错误 && <错误提示 文本={错误} />}{消息 && <成功提示 文本={消息} />}
    <卡片 标题="数据卷" 右侧={<按钮 onClick={刷新}>刷新</按钮>}>
      {!列表 ? <加载中 /> : 列表.length === 0 ? <空状态 文本="暂无数据卷" /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>名称</th><th>驱动</th><th>作用域</th><th>挂载点</th><th>操作</th></tr></thead>
          <tbody>{列表.map(v => <tr key={v.Name}><td><strong>{v.Name}</strong></td><td>{v.Driver}</td><td><徽章 文本={v.Scope} 色调="蓝" /></td><td className="mono">{v.Mountpoint}</td>
            <td><按钮 类型="危险" onClick={() => 删除(v.Name)}>删除</按钮></td></tr>)}</tbody></table></div>
      )}
    </卡片>
  </>
}

export function 网络页() {
  const [列表, 设列表] = useState<网络[] | null>(null)
  const [错误, 设错误] = useState(''); const [消息, 设消息] = useState('')
  const 刷新 = () => api.网络列表().then(设列表).catch(e => 设错误(e.message))
  useEffect(() => { 刷新() }, [])
  async function 删除(n: 网络) {
    if (!window.confirm(`确定删除网络「${n.Name}」吗?连接到该网络的容器会断开,此操作不可撤销。`)) return
    try { await api.删除网络(n.Id); 设消息('网络已删除'); await 刷新() } catch (e) { 设错误((e as Error).message) }
  }
  return <>
    {错误 && <错误提示 文本={错误} />}{消息 && <成功提示 文本={消息} />}
    <卡片 标题="网络" 右侧={<按钮 onClick={刷新}>刷新</按钮>}>
      {!列表 ? <加载中 /> : 列表.length === 0 ? <空状态 文本="暂无网络" /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>名称</th><th>ID</th><th>驱动</th><th>作用域</th><th>操作</th></tr></thead>
          <tbody>{列表.map(n => <tr key={n.Id}><td><strong>{n.Name}</strong></td><td className="mono">{n.Id.slice(0, 16)}</td><td>{n.Driver}</td><td><徽章 文本={n.Scope} 色调="蓝" /></td>
            <td><按钮 类型="危险" onClick={() => 删除(n)}>删除</按钮></td></tr>)}</tbody></table></div>
      )}
    </卡片>
  </>
}
