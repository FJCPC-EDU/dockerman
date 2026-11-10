const urls = ['https://ghcr.nju.edu.cn/v2/', 'https://ghcr.nju.edu.cn/', 'https://ghcr.io/v2/']
for (const url of urls) {
  try { const r = await fetch(url, { signal: AbortSignal.timeout(12000) }); console.log(url, '=>', r.status) }
  catch (e) { console.log(url, 'ERR', e.cause?.code || e.message) }
}