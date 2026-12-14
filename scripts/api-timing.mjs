// API 效能量測：對主要 GET API 連續呼叫，列出「冷（第一次）／暖（之後平均）」耗時、回應大小，
// 以及伺服器回報的資料庫查詢次數（Server-Timing 標頭，見 src/lib/server/requestStats.js）。
// 用途：每個效能改善的 PR 前後各跑一次，把表格貼在 PR 描述。只讀不寫（只打 GET）。
//
//   node scripts/api-timing.mjs                 印出表格
//   node scripts/api-timing.mjs --json 檔案     另外存成 JSON，之後可用 --compare 比對
//   node scripts/api-timing.mjs --compare 檔案  和之前存的 JSON 並排比較
//
// 環境變數（從 .env.local 讀）：NEXT_PUBLIC_SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY
// 選項：TIMING_BASE（預設 http://localhost:3000）、TIMING_MANAGER_NAME（以誰的身分呼叫，必填）、
//       TIMING_LEAGUE_ID（指定聯盟；沒設就用該帳號的第一個聯盟）、TIMING_ROUNDS（每支 API 呼叫幾次，預設 4）
// 注意：本機 dev server 的 Server-Timing 預設開啟；打 production 要在網址加 ?debug=1（本腳本會自動加）。
import fs from 'node:fs'
import { createClient } from '@supabase/supabase-js'

const args = process.argv.slice(2)
const argOf = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : null }
const jsonOut = argOf('--json')
const compareFile = argOf('--compare')

for (const f of ['.env.local', '.env']) {
  if (!fs.existsSync(f)) continue
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
}
const BASE = process.env.TIMING_BASE || 'http://localhost:3000'
const NAME = process.env.TIMING_MANAGER_NAME
const ROUNDS = Number(process.env.TIMING_ROUNDS || 4)
if (!NAME) { console.error('請設定 TIMING_MANAGER_NAME（用哪個帳號的身分呼叫）'); process.exit(2) }

const { issueSession, passwordVersion } = await import('../src/lib/shared/session.js')
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const { data: me } = await db.from('managers').select('manager_id,password').eq('name', NAME).single()
if (!me) { console.error('找不到帳號', NAME); process.exit(2) }
const cookie = `user_id=${me.manager_id}; session=${await issueSession(me.manager_id, await passwordVersion(me.password))}`
let LEAGUE = process.env.TIMING_LEAGUE_ID
if (!LEAGUE) {
  const { data: lm } = await db.from('league_members').select('league_id').eq('manager_id', me.manager_id).limit(1)
  LEAGUE = lm?.[0]?.league_id
}
if (!LEAGUE) { console.error('這個帳號沒有任何聯盟，請設定 TIMING_LEAGUE_ID'); process.exit(2) }

const L = `/api/league/${LEAGUE}`
const ROUTES = [
  '/api/navbar/bootstrap', '/api/home/bootstrap', '/api/username',
  L, `${L}/overview-bootstrap`, `${L}/roster-bootstrap`, `${L}/players-bootstrap`,
  '/api/playerslist', '/api/playerStats/batting-summary', '/api/playerStats/pitching-summary',
  `${L}/transactions`, `${L}/acquisitions?manager_id=${me.manager_id}`, `${L}/weekly-ip?manager_id=${me.manager_id}`,
  `${L}/standings`, `${L}/draft/state`, `${L}/roster?manager_id=${me.manager_id}`, `${L}/ownership`, '/api/starting-status',
]

const parseTiming = (h) => {
  const m = h && h.match(/db;desc="(\d+) queries";dur=(\d+)/)
  return m ? { queries: Number(m[1]), dbMs: Number(m[2]) } : { queries: null, dbMs: null }
}

const rows = []
for (const route of ROUTES) {
  const samples = []
  let status = 0, bytes = 0, queries = null
  for (let i = 0; i < ROUNDS; i++) {
    const url = BASE + route + (route.includes('?') ? '&' : '?') + 'debug=1'
    const t0 = performance.now()
    const res = await fetch(url, { headers: { cookie } })
    const buf = await res.arrayBuffer()
    samples.push(performance.now() - t0)
    status = res.status; bytes = buf.byteLength
    if (i === 0) queries = parseTiming(res.headers.get('server-timing')).queries
  }
  const warm = samples.slice(1)
  rows.push({
    route: route.replace(LEAGUE, '[league]').replace(me.manager_id, '[me]').split('?')[0],
    status, bytesKB: +(bytes / 1024).toFixed(1), queries,
    coldMs: Math.round(samples[0]), warmMs: Math.round(warm.reduce((a, b) => a + b, 0) / Math.max(1, warm.length)),
  })
}

const base = compareFile ? Object.fromEntries(JSON.parse(fs.readFileSync(compareFile, 'utf8')).map((r) => [r.route, r])) : null
const pad = (s, n) => String(s).padEnd(n)
console.log(`| API | 狀態 | 大小 KB | 查詢數 | 冷 ms | 暖 ms |${base ? ' 改前→改後（查詢／KB／暖 ms） |' : ''}`)
console.log(`|---|---|---|---|---|---|${base ? '---|' : ''}`)
for (const r of rows) {
  const b = base?.[r.route]
  const diff = b ? ` ${b.queries ?? '?'}→${r.queries ?? '?'}／${b.bytesKB}→${r.bytesKB}／${b.warmMs}→${r.warmMs} |` : ''
  console.log(`| ${pad(r.route, 38)} | ${r.status} | ${r.bytesKB} | ${r.queries ?? '-'} | ${r.coldMs} | ${r.warmMs} |${diff}`)
}
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(rows, null, 2))
