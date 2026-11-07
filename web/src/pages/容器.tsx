import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 容器 as 容器类型 } from '../types'
import { 卡片, 按钮, 徽章, 空状态, 错误提示, 成功提示, 加载中, 容器名, 格式化时间 } from '../components'

const 操作表: { 键: string; 文案: string; 类型?: '主要' | '危险' | '默认' }[] = [
  { 键: 'start', 文案: '启动' }, { 键: 'stop', 文案: '停止' },
  { 键: 'restart', 文案: '重启', 类型: '主要' }, { 键: 'pause', 文案: '暂停' },
  { 键: 'unpause', 文案: '恢复' }, { 键: 'kill', 文案: '强制结束' },
]

export function 容器页() {
  const [列表, 设列表] = useState<容器类型[] | null>(null)
  const [错误, 设错误] = useState('')
  const [消息, 设消息] = useState('')
  const [忙碌, 设忙碌] = useState('')
  const [日志, 设日志] = useState<{ 名称: string; 内容: string } | null>(null)
  const [详情, 设详情] = useState<{ 名称: string; 内容: string } | null>(null)

  const 刷新 = () => api.容器列表().then(设列表).catch(e => 设错误(e.message))
  useEffect(() => { 刷新() }, [])

  async function 执行(c: 容器类型, 动作: string) {
    设忙碌(c.Id + 动作); 设错误(''); 设消息('')
    try {
      const r = await api.容器操作(c.Id, 动作)
      设消息(`${容器名(c)}：${r.message}`)
      await 刷新()
    } catch (e) { 设错误((e as Error).message) } finally { 设忙碌('') }
  }

  async function 删除(c: 容器类型) {
    const 强制 = window.confirm(`确定删除容器「${容器名(c)}」吗?运行中的容器将强制终止,此操作不可撤销。`)
    if (!强制) return
    设忙碌(c.Id + 'del'); 设错误('')
    try {
      await api.删除容器(c.Id, true)
      设消息(`容器「${容器名(c)}」已删除`)
      await 刷新()
    } catch (e) { 设错误((e as Error).message) } finally { 设忙碌('') }
  }

  async function 看日志(c: 容器类型) {
    try { 设日志({ 名称: 容器名(c), 内容: (await api.容器日志(c.Id)).logs }) }
    catch (e) { 设错误((e as Error).message) }
  }

  async function 看详情(c: 容器类型) {
    try { 设详情({ 名称: 容器名(c), 内容: JSON.stringify(await api.容器详情(c.Id), null, 2) }) }
    catch (e) { 设错误((e as Error).message) }
  }

  return <>
    {错误 && <错误提示 文本={错误} />}
    {消息 && <成功提示 文本={消息} />}
    <卡片 标题="容器列表" 右侧={<按钮 onClick={刷新}>刷新</按钮>}>
      {!列表 ? <加载中 /> : 列表.length === 0 ? <空状态 文本="暂无容器" /> : (
        <div className="table-wrap"><table className="table"><thead><tr>
          <th>名称</th><th>镜像</th><th>状态</th><th>创建时间</th><th>操作</th>
        </tr></thead><tbody>
          {列表.map(c => <tr key={c.Id}>
            <td><button className="link" onClick={() => 看详情(c)}>{容器名(c)}</button><div className="sub">{c.Id.slice(0, 12)}</div></td>
            <td className="mono">{c.Image}</td>
            <td><徽章 文本={c.State} 色调={c.State === 'running' ? '绿' : c.State === 'paused' ? '黄' : '灰'} /><div className="sub">{c.Status}</div></td>
            <td>{格式化时间(c.Created)}</td>
            <td><div className="actions">
              {操作表.map(o => <按钮 key={o.键} 类型={o.类型} 禁用={忙碌 === c.Id + o.键} onClick={() => 执行(c, o.键)}>{o.文案}</按钮>)}
              <按钮 类型="幽灵" onClick={() => 看日志(c)}>日志</按钮>
              <按钮 类型="危险" 禁用={忙碌 === c.Id + 'del'} onClick={() => 删除(c)}>删除</按钮>
            </div></td>
          </tr>)}
        </tbody></table></div>
      )}
    </卡片>
    {日志 && <卡片 标题={`日志 · ${日志.名称}`} 右侧={<按钮 类型="幽灵" onClick={() => 设日志(null)}>关闭</按钮>}>
      <pre className="code">{日志.内容 || '（无日志）'}</pre>
    </卡片>}
    {详情 && <卡片 标题={`详情 · ${详情.名称}`} 右侧={<按钮 类型="幽灵" onClick={() => 设详情(null)}>关闭</按钮>}>
      <pre className="code">{详情.内容}</pre>
    </卡片>}
  </>
}
