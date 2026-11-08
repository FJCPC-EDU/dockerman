// 下载 QEMU 安装包与 Alpine 镜像(本机无 WSL/Hyper-V,用 QEMU TCG 起真 Docker 环境)
import fs from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'

const targets = [
  { url: 'https://qemu.weilnetz.de/w64/2025/qemu-w64-setup-20250826.exe', out: '.tools/qemu-setup.exe' },
  { url: 'https://dl-cdn.alpinelinux.org/alpine/v3.20/releases/x86_64/alpine-virt-3.20.3-x86_64.iso', out: '.tools/alpine-virt.iso' },
]

async function get(url, out) {
  if (fs.existsSync(out) && fs.statSync(out).size > 1024 * 1024) {
    console.log('skip (exists):', out, fs.statSync(out).size)
    return
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(30 * 60 * 1000) })
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`)
  const tmp = out + '.part'
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmp))
  fs.renameSync(tmp, out)
  console.log('saved', out, fs.statSync(out).size)
}

for (const t of targets) {
  try { await get(t.url, t.out) } catch (e) { console.error('FAIL', t.url, e.message) }
}
console.log('done')