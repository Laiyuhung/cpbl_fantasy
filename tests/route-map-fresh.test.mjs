import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

// route 增減了卻沒重新產生對照表（docs/architecture/route-map.md）就失敗，避免文件悄悄過期。
// 只比對「有哪些 route」，不比對前端呼叫處數（那個會隨前端修改變動，不需要每次都重產）。
const apiRoot = path.resolve('src/app/api')
const urls = []
;(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f)
    if (fs.statSync(p).isDirectory()) walk(p)
    else if (f === 'route.js') {
      const rel = path.relative(apiRoot, path.dirname(p)).replace(/\\/g, '/')
      urls.push('/api' + (rel ? '/' + rel : ''))
    }
  }
})(apiRoot)

test('route-map.md 列出的 route 與目前的 API route 完全一致', () => {
  const doc = fs.readFileSync('docs/architecture/route-map.md', 'utf8')
  const listed = [...doc.matchAll(/^\| `(\/api[^`]*)` \|/gm)].map((m) => m[1])
  const missing = urls.filter((u) => !listed.includes(u))
  const stale = listed.filter((u) => !urls.includes(u))
  assert.deepEqual({ missing, stale }, { missing: [], stale: [] }, '請執行 node scripts/gen-route-map.mjs 並提交 docs/architecture/route-map.md')
})
