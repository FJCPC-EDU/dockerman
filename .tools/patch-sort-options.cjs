// 为各列表页补充排序选项与刷新回调
const fs = require('fs')

function patch(file, pairs) {
  let s = fs.readFileSync(file, 'utf8')
  let hit = 0
  for (const [a, b] of pairs) {
    if (!s.includes(a)) { console.log('MISS', file, a.slice(0, 60)); continue }
    s = s.split(a).join(b); hit++
  }
  fs.writeFileSync(file, s)
  console.log(file, 'patched', hit)
}

patch('pages/容器.tsx', [
  ["      排序: '默认排序',", "      排序: '默认排序',\n      排序选项: ['默认排序', '按名称', '按镜像', '按状态', '按端口'],\n      on刷新: 刷新,"],
])

patch('pages/镜像.tsx', [
  ["      排序: '默认排序',", "      排序: '默认排序',\n      排序选项: ['默认排序', '按名称', '按状态', '按大小', '按创建时间'],\n      on刷新: 刷新,"],
])

patch('pages/编排.tsx', [
  ["      排序: '默认排序',", "      排序: '默认排序',\n      排序选项: ['默认排序', '按名称', '按容器数量', '按项目路径', '按服务'],\n      on刷新: 刷新,"],
])

patch('pages/卷与网络.tsx', [
  ["      排序: '默认排序',\n      分组: [{ 项: [{ 标签: '全部' }, { 标签: '已使用' }, { 标签: '未使用' }] }],\n      主按钮: { 标签: '新建卷', 图标: '加号' },",
   "      排序: '默认排序',\n      排序选项: ['默认排序', '按名称', '按驱动', '按挂载点'],\n      on刷新: 刷新,\n      分组: [{ 项: [{ 标签: '全部' }, { 标签: '已使用' }, { 标签: '未使用' }] }],\n      主按钮: { 标签: '新建卷', 图标: '加号' },"],
])

patch('pages/端口.tsx', [
  ["export function 端口页() {", "export function 端口页() {\n  // 端口页为双栏布局,搜索与筛选在前端按行过滤\n"],
])
console.log('done')