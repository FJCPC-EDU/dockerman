// 下载工具:本机 curl/PowerShell 的 TLS 不可用,Node 内置 fetch 可用。
import { writeFile } from 'node:fs/promises'
const [url, out] = process.argv.slice(2)
if (!url || !out) { console.error('用法: node fetch.mjs <url> <输出文件>'); process.exit(2) }
const res = await fetch(url, { signal: AbortSignal.timeout(600000) })
if (!res.ok) { console.error(`下载失败: HTTP ${res.status}`); process.exit(1) }
const buf = Buffer.from(await res.arrayBuffer())
await writeFile(out, buf)
console.log(`已下载 ${buf.length} 字节 -> ${out}`)
