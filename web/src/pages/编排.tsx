import { useEffect, useState } from 'react'
import { api } from '../api'
import type { 编排项目 } from '../types'
import { 卡片, 按钮, 徽章, 空状态, 错误提示, 成功提示, 加载中, 格式化时间 } from '../components'

const 示例 = `services:
  relay:
    image: mawjgit/heart-rate-share:latest
    ports:
      - "8765:8765"
    restart: unless-stopped
`

export function 编排页() {
  const [列表, 设列表] = useState<编排项目[] | null>(null)
  const [错误, 设错误] = useState('')
  const [消息, 设消息] = useState('')
  const [名称, 设名称] = useState('')
  const [内容, 设内容] = useState(示例)
  const [编辑中, 设编辑中] = useState<string | null>(null)
  const [编辑内容, 设编辑内容] = useState('')

  const 刷新 = () => api.项目列表().then(设列表).catch(e => 设错误(e.message))
  useEffect(() => { 刷新() }, [])

  async function 创建() {
    if (!名称.trim()) { 设错误('请填写项目名称'); return }
    设错误(''); 设消息('')
    try { await api.创建项目(名称.trim(), 内容); 设消息('项目已创建'); 设名称(''); await 刷新() }
    catch (e) { 设错误((e as Error).message) }
  }

  async function 保存编辑(name: string) {
    try { await api.更新项目(name, 编辑内容); 设消息('编排内容已保存'); 设编辑中(null); await 刷新() }
    catch (e) { 设错误((e as Error).message) }
  }

  async function 操作(name: string, action: 'start' | 'stop') {
    设错误(''); 设消息('')
    try { await api.项目操作(name, action); 设消息(`项目「${name}」${action === 'start' ? '已启动' : '已停止'}`); await 刷新() }
    catch (e) { 设错误((e as Error).message) }
  }

  async function 删除(name: string) {
    if (!window.confirm(`确定删除编排项目「${name}」吗?此操作只删除本地记录,不会自动清理已部署的容器。`)) return
    try { await api.删除项目(name); 设消息('项目已删除'); await 刷新() }
    catch (e) { 设错误((e as Error).message) }
  }

  return <>
    {错误 && <错误提示 文本={错误} />}
    {消息 && <成功提示 文本={消息} />}
    <卡片 标题="新建编排项目">
      <div className="form-row"><input className="input" value={名称} onChange={e => 设名称(e.target.value)} placeholder="项目名称,例如 heart" /></div>
      <textarea className="textarea" value={内容} onChange={e => 设内容(e.target.value)} rows={8} spellCheck={false} />
      <div className="form-row"><按钮 类型="主要" onClick={创建}>创建项目</按钮></div>
    </卡片>
    <卡片 标题="编排项目" 右侧={<按钮 onClick={刷新}>刷新</按钮>}>
      {!列表 ? <加载中 /> : 列表.length === 0 ? <空状态 文本="暂无项目" /> : 列表.map(p => (
        <div className="project" key={p.name}>
          <div className="project-head">
            <div><strong>{p.name}</strong> <徽章 文本={p.status} 色调={p.status === '运行中' ? '绿' : '灰'} /></div>
            <div className="actions">
              <按钮 类型="主要" onClick={() => 操作(p.name, 'start')}>启动</按钮>
              <按钮 onClick={() => 操作(p.name, 'stop')}>停止</按钮>
              <按钮 类型="幽灵" onClick={() => { 设编辑中(编辑中 === p.name ? null : p.name); 设编辑内容(p.compose) }}>编辑</按钮>
              <按钮 类型="危险" onClick={() => 删除(p.name)}>删除</按钮>
            </div>
          </div>
          <div className="sub">创建于 {格式化时间(Date.parse(p.createdAt) / 1000)}</div>
          {编辑中 === p.name ? <div className="project-edit">
            <textarea className="textarea" value={编辑内容} onChange={e => 设编辑内容(e.target.value)} rows={10} spellCheck={false} />
            <div className="form-row"><按钮 类型="主要" onClick={() => 保存编辑(p.name)}>保存</按钮><按钮 类型="幽灵" onClick={() => 设编辑中(null)}>取消</按钮></div>
          </div> : <pre className="code">{p.compose}</pre>}
        </div>
      ))}
    </卡片>
  </>
}
