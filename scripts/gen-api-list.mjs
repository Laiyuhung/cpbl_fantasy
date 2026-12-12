// 產生 docs/api-routes.md：掃描 src/app/api，列出每支 API 的網址與支援的 HTTP 方法。
//   node scripts/gen-api-list.mjs
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve('src/app/api')
const rows = []
;(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f)
    if (fs.statSync(p).isDirectory()) walk(p)
    else if (f === 'route.js') {
      const s = fs.readFileSync(p, 'utf8')
      const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].filter((m) =>
        new RegExp(`export\\s+(async\\s+)?function\\s+${m}\\b|export\\s+const\\s+${m}\\b|export\\s*\\{[^}]*\\b${m}\\b`).test(s))
      let url = '/api/' + path.relative(root, path.dirname(p)).replace(/\\/g, '/')
      if (url === '/api/.') url = '/api'
      rows.push({ url, methods })
    }
  }
})(root)
rows.sort((a, b) => a.url.localeCompare(b.url))

const groups = new Map()
for (const r of rows) {
  const g = r.url.split('/')[2] || '(root)'
  if (!groups.has(g)) groups.set(g, [])
  groups.get(g).push(r)
}
let md = `# API 一覽表\n\n> 由 \`node scripts/gen-api-list.mjs\` 自動產生（共 ${rows.length} 支），請不要手動修改。\n> 命名規則見 [api-naming.md](api-naming.md)。\n\n`
for (const [g, list] of groups) {
  md += `## /api/${g}（${list.length}）\n\n| 網址 | 方法 |\n|---|---|\n`
  for (const r of list) md += `| \`${r.url}\` | ${r.methods.join(', ') || '—'} |\n`
  md += '\n'
}
fs.writeFileSync('docs/api-routes.md', md)
console.log(`已寫入 docs/api-routes.md（${rows.length} 支 API、${groups.size} 組）`)
