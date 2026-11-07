import { useEffect, useState } from 'react'
import { api } from '../api'
import { 卡片, 按钮, 错误提示, 成功提示, 加载中 } from '../components'

export function 设置页() {
  const [地址, 设地址] = useState('')
  const [版本, 设版本] = useState('')
  const [原始, 设原始] = useState('')
  const [错误, 设错误] = useState(''); const [消息, 设消息] = useState('')
  const [载入中, 设载入中] = useState(true)

  useEffect(() => {
    api.读取设置().then(s => { 设地址(s.engine); 设原始(s.engine); 设版本(s.apiVersion); 设载入中(false) })
      .catch(e => { 设错误(e.message); 设载入中(false) })
  }, [])

  async function 保存() {
    设错误(''); 设消息('')
    try { const s = await api.保存设置(地址.trim()); 设地址(s.engine); 设原始(s.engine); 设版本(s.apiVersion); 设消息('引擎地址已更新并验证通过') }
    catch (e) { 设错误((e as Error).message) }
  }

  if (载入中) return <加载中 />
  return <>
    {错误 && <错误提示 文本={错误} />}{消息 && <成功提示 文本={消息} />}
    <卡片 标题="引擎连接">
      <p className="hint">填入 Docker Engine 地址。保存前会先连接验证,验证失败不会修改当前配置。</p>
      <div className="form-row">
        <input className="input" value={地址} onChange={e => 设地址(e.target.value)} placeholder="tcp://127.0.0.1:2375 或 unix:///var/run/docker.sock" />
        <按钮 类型="主要" onClick={保存}>保存并验证</按钮>
      </div>
      <dl className="kv"><dt>当前地址</dt><dd className="mono">{原始}</dd><dt>API 版本</dt><dd>{版本}</dd></dl>
      <p className="hint">支持格式:<code>tcp://主机:端口</code>、<code>unix://套接字路径</code>。默认按平台自动选择。</p>
    </卡片>
    <卡片 标题="关于">
      <dl className="kv"><dt>名称</dt><dd>Dockerman</dd><dt>后端</dt><dd>Go</dd><dt>前端</dt><dd>TypeScript + React</dd><dt>界面语言</dt><dd>简体中文</dd></dl>
    </卡片>
  </>
}
