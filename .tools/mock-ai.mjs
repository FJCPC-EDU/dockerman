// 本地 mock OpenAI 兼容服务,仅用于验证 AI 转发链路(只监听 127.0.0.1)
import http from 'node:http'

const server = http.createServer((req, res) => {
  let body = ''
  req.on('data', c => body += c)
  req.on('end', () => {
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/v1/models') {
      res.end(JSON.stringify({ data: [{ id: 'mock-model' }, { id: 'mock-model-large' }] }))
    } else if (req.url === '/v1/chat/completions') {
      const p = JSON.parse(body || '{}')
      const 全部文本 = (p.messages || []).map(m => m.content || '').join(' ')
      const content = /nginx|静态站点|compose/i.test(全部文本)
        ? 'services:\n  web:\n    image: nginx:alpine\n    ports:\n      - "8080:80"\n'
        : 'pong'
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }))
    } else {
      res.statusCode = 404
      res.end(JSON.stringify({ error: 'not found' }))
    }
  })
})
server.listen(9999, '127.0.0.1', () => console.log('mock-ai ready on 127.0.0.1:9999'))