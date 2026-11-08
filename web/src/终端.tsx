import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'

// 容器终端:通过 WebSocket 与容器里的 shell 直通。
// 文本帧 = 用户输入,二进制帧 = shell 输出。
export function 终端弹窗({ 容器, 关闭 }: { 容器: { id: string; name: string }; 关闭: () => void }) {
  const 容器引用 = useRef<HTMLDivElement>(null)
  const [状态, 设状态] = useState<'连接中' | '已连接' | '已断开' | '失败'>('连接中')
  const [错误, 设错误] = useState('')
  const [shell, 设shell] = useState('/bin/sh')
  const socket = useRef<WebSocket | null>(null)
  const term = useRef<Terminal | null>(null)
  const fit = useRef<FitAddon | null>(null)

  useEffect(() => {
    const 终端 = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      theme: { background: '#0f172a', foreground: '#e2e8f0', cursor: '#22c55e' },
      scrollback: 2000,
    })
    const 适配 = new FitAddon()
    终端.loadAddon(适配)
    if (容器引用.current) {
      终端.open(容器引用.current)
      适配.fit()
    }
    term.current = 终端
    fit.current = 适配

    const onResize = () => 适配.fit()
    window.addEventListener('resize', onResize)

    const 协议 = location.protocol === 'https:' ? 'wss' : 'ws'
    const url = `${协议}://${location.host}/api/containers/${encodeURIComponent(容器.id)}/exec?shell=${encodeURIComponent(shell)}`
    const ws = new WebSocket(url)
    ws.binaryType = 'arraybuffer'
    socket.current = ws

    ws.onopen = () => { 设状态('已连接'); 终端.focus() }
    ws.onmessage = e => {
      if (typeof e.data === 'string') 终端.write(e.data)
      else 终端.write(new Uint8Array(e.data as ArrayBuffer))
    }
    ws.onerror = () => { 设状态('失败'); 设错误('无法连接到容器,请确认容器正在运行且镜像内有 ' + shell) }
    ws.onclose = () => { 设状态(s => s === '失败' ? s : '已断开'); 终端.write('\r\n\x1b[33m[连接已关闭]\x1b[0m\r\n') }

    终端.onData(d => {
      if (ws.readyState === WebSocket.OPEN) ws.send(d)
    })

    return () => {
      window.removeEventListener('resize', onResize)
      ws.close()
      终端.dispose()
    }
  }, [容器.id, shell])

  return <div className="modal-mask" onClick={关闭}>
    <div className="modal" style={{ width: 'min(900px, 100%)' }} onClick={e => e.stopPropagation()} role="dialog" aria-modal="true" aria-label="容器终端">
      <div className="modal-head">
        <h3 className="modal-title">终端 · {容器.name}</h3>
        <span className={`chip ${状态 === '已连接' ? 'chip-green' : 状态 === '失败' ? 'chip-red' : 'chip-gray'}`}
          style={{ marginLeft: 10 }}>{状态}</span>
        <select className="input" style={{ width: 120, height: 28, marginLeft: 8 }} value={shell}
          onChange={e => 设shell(e.target.value)}>
          <option value="/bin/sh">/bin/sh</option>
          <option value="/bin/bash">/bin/bash</option>
          <option value="/bin/ash">/bin/ash</option>
        </select>
        <button className="icon-btn" style={{ marginLeft: 'auto' }} onClick={关闭} title="关闭">✕</button>
      </div>
      <div className="modal-body" style={{ padding: 10 }}>
        {错误 && <div className="notice err">⚠ {错误}</div>}
        <div ref={容器引用} className="term-host" />
      </div>
      <div className="modal-foot">
        <span style={{ marginRight: 'auto', fontSize: '.72rem', color: 'var(--ink-4)' }}>
          输入直接发送到容器;切换 shell 会重新连接
        </span>
        <button className="btn btn-primary" onClick={关闭}>关闭</button>
      </div>
    </div>
  </div>
}