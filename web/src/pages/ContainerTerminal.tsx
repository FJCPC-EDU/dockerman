import { useEffect, useRef, useState } from 'react'
import { api, seg, ApiError, type ContainerExecResp, type ContainersResp } from '../api'
import { useLoad } from '../lib'
import StateBlock, { classifyError } from '../components/StateBlock'
import { containerStateLabel } from './container-state'
import './container-tools.css'

interface Entry { id: number; command: string; output: string; exit: number | null; timedOut: boolean; running: boolean; at: number }

export default function ContainerTerminal() {
  const list = useLoad<ContainersResp>(() => api.get<ContainersResp>('/api/containers'))
  const containers = list.data?.containers ?? []
  const [selected, setSelected] = useState('')
  const current = containers.find((c) => c.id === selected) ?? containers[0]
  const [sessions, setSessions] = useState<Record<string, Entry[]>>({})
  const [command, setCommand] = useState('')
  const [hist, setHist] = useState(-1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const seq = useRef(0)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const activeId = current?.id ?? ''
  const entries = sessions[activeId] ?? []

  useEffect(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight }) }, [entries])
  useEffect(() => { setError(''); setHist(-1) }, [activeId])
  useEffect(() => { if (!current?.protected) inputRef.current?.focus() }, [busy, activeId, current?.protected])

  async function run(text: string) {
    const cmd = text.trim()
    if (!activeId || !cmd || busy || current?.protected) return
    const id = ++seq.current
    const entry: Entry = { id, command: cmd, output: '', exit: null, timedOut: false, running: true, at: Date.now() }
    setSessions((prev) => ({ ...prev, [activeId]: [...(prev[activeId] ?? []), entry] }))
    setCommand(''); setHist(-1); setBusy(true); setError('')
    try {
      const r = await api.post<ContainerExecResp>(`/api/containers/${seg(activeId)}/exec`, { command: cmd, timeout_seconds: 60 })
      setSessions((prev) => ({ ...prev, [activeId]: (prev[activeId] ?? []).map((e) => e.id === id ? { ...e, output: r.output || '', exit: r.exit_code, timedOut: r.timed_out === true, running: false } : e) }))
    } catch (err) {
      const msg = err instanceof Error ? err.message : '执行失败'
      setSessions((prev) => ({ ...prev, [activeId]: (prev[activeId] ?? []).map((e) => e.id === id ? { ...e, output: msg, exit: -1, running: false } : e) }))
      setError(msg)
    } finally { setBusy(false) }
  }

  function clear() { if (activeId) setSessions((prev) => ({ ...prev, [activeId]: [] })) }
  function recall(delta: number) {
    const history = entries.map((e) => e.command)
    if (!history.length) return
    if (hist < 0) {
      if (delta > 0) return
      setHist(history.length - 1); setCommand(history[history.length - 1]); return
    }
    const next = hist + delta
    if (next < 0) { setHist(0); setCommand(history[0]); return }
    if (next >= history.length) { setHist(-1); setCommand(''); return }
    setHist(next); setCommand(history[next])
  }
  const listError = list.error ?? (list.data && (!list.data.connected || list.data.error) ? new ApiError(503, list.data.error || 'Docker 未连接') : null)

  return <div className="page-body container-tools">
    <div className="page-head"><div><h1>终端</h1><p className="text-muted">对容器执行单条 Shell 命令（/bin/sh -lc），每次调用独立；超时 60 秒。</p></div></div>
    <div className="container-tools-layout">
      <aside className="container-sidebar" aria-label="容器列表">
        <div className="container-sidebar-head"><strong>容器</strong><span className="text-muted small">{containers.length}</span></div>
        {listError ? <StateBlock kind={classifyError(listError) ?? 'error'} message={listError.message} onRetry={list.reload} /> : list.loading ? <StateBlock kind="loading" /> : containers.length === 0 ? <StateBlock kind="empty" message="暂无容器" /> : <ul>{containers.map((c) => <li key={c.id}>
          <button type="button" className={`container-sidebar-item ${current?.id === c.id ? 'active' : ''}`} onClick={() => { setSelected(c.id); inputRef.current?.focus() }}>
            <span className={`state-dot state-${c.state}`} aria-hidden="true" />
            <span className="container-sidebar-name"><strong>{c.name}</strong><span className="text-muted small">{c.image}</span></span>
            <span className="tag tag-muted">{containerStateLabel(c.state)}</span>
          </button>
        </li>)}</ul>}
      </aside>
      <section className="container-tool-main" aria-label="容器终端">
        <div className="container-tool-bar"><span className="text-muted small terminal-current">{current ? `${current.name} · ${containerStateLabel(current.state)}` : '未选择容器'}</span><button type="button" className="btn btn-secondary btn-sm" disabled={!entries.length} onClick={clear}>清空</button><span className="text-muted small">共 {entries.length} 次执行</span></div>
        {current?.protected && <div className="callout callout-warn">DockerMan 自身容器受保护，终端命令执行已禁用。</div>}
        {error && <div className="callout callout-danger">{error}</div>}
        {!current ? <StateBlock kind="empty" message="从左侧选择一个容器" /> : <div className="container-terminal">
          <div className="terminal-scroll" ref={scrollRef} onClick={() => inputRef.current?.focus()}>
            {entries.length === 0 && <p className="terminal-hint">输入命令并回车执行，例如 <code>ls -la /</code>。↑/↓ 调历史，Ctrl+L 清屏。</p>}
            {entries.map((e) => <div className="terminal-entry" key={e.id}>
              <div className="terminal-cmd"><span className="terminal-prompt">$</span> {e.command}<span className={`terminal-exit ${e.running ? 'text-muted' : e.exit === 0 ? 'text-success' : 'text-danger'}`}>{e.running ? '运行中…' : e.timedOut ? '超时' : `exit ${e.exit}`}</span></div>
              {e.output && <pre className="terminal-output">{e.output}</pre>}
            </div>)}
          </div>
          <form className="terminal-input-row" onSubmit={(e) => { e.preventDefault(); void run(command) }}>
            <span className="terminal-prompt">{current.name} $</span>
            <input ref={inputRef} className="terminal-input" value={command} onChange={(e) => { setCommand(e.target.value); setHist(-1) }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp') { e.preventDefault(); recall(-1) }
                else if (e.key === 'ArrowDown') { e.preventDefault(); recall(1) }
                else if (e.key.toLowerCase() === 'l' && e.ctrlKey) { e.preventDefault(); clear() }
              }}
              placeholder="输入命令，回车执行" aria-label="终端命令输入" disabled={current.protected} spellCheck={false} autoComplete="off" autoFocus />
          </form>
        </div>}
        <div className="terminal-quick">
          {['ls -la /', 'pwd', 'ps aux', 'cat /etc/os-release', 'df -h'].map((c) => <button key={c} type="button" className="btn btn-xs btn-secondary" disabled={!current || busy || current?.protected} onClick={() => void run(c)}>{c}</button>)}
        </div>
      </section>
    </div>
  </div>
}