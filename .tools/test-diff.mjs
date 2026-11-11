const B = 'http://127.0.0.1:8080'
const diff = (before, after) => fetch(B + '/api/compose/diff', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ before, after }), signal: AbortSignal.timeout(30000),
}).then(r => r.json())

const before = 'services:\n  web:\n    image: nginx:1.0\n    ports:\n      - "8080:80"'
const after = 'services:\n  web:\n    image: nginx:2.0\n    ports:\n      - "8080:80"\n  db:\n    image: redis'
const d = await diff(before, after)
console.log('hasChanges', d.hasChanges, '| added', d.added, 'removed', d.removed, '| total', d.summary.total)
console.log('行:', d.lines.map(l => l.kind[0] + ':' + l.text).join(' / '))
const e = await diff('a\nb', 'a\nb')
console.log('无变更:', e.hasChanges, e.summary.total)
const f = await diff('', 'services:\n  web:\n    image: nginx')
console.log('全新增:', f.hasChanges, 'added', f.added, 'removed', f.removed)