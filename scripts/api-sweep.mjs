// API 契約掃描：用指定帳號的身分呼叫所有 GET 路由，記錄狀態碼與錯誤訊息，並和基準快照比對。
// 用途：重構前後確認「所有 API 的行為沒有變」。只讀不寫（只打 GET）。
//
//   node scripts/api-sweep.mjs snapshot <檔案>            先在重構前存基準
//   node scripts/api-sweep.mjs compare  <檔案>            重構後比對，有差異就結束代碼 1
//
// 環境變數（從 .env.local 讀）：NEXT_PUBLIC_SUPABASE_URL、SUPABASE_SERVICE_ROLE_KEY（用來找測試帳號並簽 session）
// 選項：SWEEP_BASE（預設 http://localhost:3000）、SWEEP_MANAGER_NAME（以哪個帳號的身分呼叫，必填）
import fs from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'

const [mode, file] = process.argv.slice(2)
if (!['snapshot', 'compare'].includes(mode) || !file) {
  console.error('用法：node scripts/api-sweep.mjs snapshot|compare <檔案>')
  process.exit(2)
}
for (const f of ['.env.local', '.env']) {
  if (!fs.existsSync(f)) continue
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
}
const BASE = process.env.SWEEP_BASE || 'http://localhost:3000'
const NAME = process.env.SWEEP_MANAGER_NAME
if (!NAME) { console.error('請設定 SWEEP_MANAGER_NAME（用哪個帳號的身分呼叫）'); process.exit(2) }

const { issueSession, passwordVersion } = await import('../src/lib/shared/session.js')
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY)
const { data: me } = await db.from('managers').select('manager_id,password').eq('name', NAME).single()
if (!me) { console.error('找不到帳號', NAME); process.exit(2) }
const cookie = `user_id=${me.manager_id}; session=${await issueSession(me.manager_id, await passwordVersion(me.password))}`
const { data: lm } = await db.from('league_members').select('league_id').eq('manager_id', me.manager_id).limit(1)
const { data: pl } = await db.from('player_list').select('player_id').limit(1)
const LEAGUE = lm?.[0]?.league_id || '00000000-0000-0000-0000-000000000000'
const PLAYER = pl?.[0]?.player_id || '1'

const root = path.resolve('src/app/api')
const routes = []
;(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const p = path.join(d, f)
    if (fs.statSync(p).isDirectory()) walk(p)
    else if (f === 'route.js' && /export\s+(async\s+)?function\s+GET\b|export\s+const\s+GET\b/.test(fs.readFileSync(p, 'utf8'))) {
      let r = '/api/' + path.relative(root, path.dirname(p)).replace(/\\/g, '/')
      if (r === '/api/.') r = '/api'
      // 排程、登出、會寫入或打外部網站的不掃
      if (/^\/api\/(cron|logout|auth)/.test(r) || /\/(ingest|probe)\b/.test(r)) continue
      r = r.replace(/\[leagueId\]|\[id\]/g, LEAGUE).replace(/\[managerId\]/g, me.manager_id).replace(/\[playerId\]/g, PLAYER)
        .replace(/\[(\w+)\]/g, '00000000-0000-0000-0000-000000000000')
      routes.push(r)
    }
  }
})(root)
routes.sort()
const PARAMS = { '/api/cpbl-schedule': '?date=2026-12-12', '/api/schedule/daily': '?date=2026-12-12' }

const keysOf = (j) => (j && typeof j === 'object' && !Array.isArray(j)) ? Object.keys(j).sort().join(',') : Array.isArray(j) ? 'array' : typeof j
const results = {}
let i = 0
async function worker() {
  while (i < routes.length) {
    const r = routes[i++]
    try {
      const res = await fetch(BASE + r + (PARAMS[r] || ''), { headers: { cookie, 'x-bootstrap-request': '1' }, redirect: 'manual', signal: AbortSignal.timeout(30000) })
      const txt = await res.text()
      let j = null; try { j = JSON.parse(txt) } catch {}
      const err = j && typeof j === 'object' ? (j.error || j.message || null) : null
      results[r] = { status: res.status, error: typeof err === 'string' ? err : err ? JSON.stringify(err) : null, shape: j === null ? 'non-json' : keysOf(j) }
    } catch (e) { results[r] = { status: 0, error: '逾時或連線失敗', shape: '' } }
  }
}
await Promise.all([worker(), worker(), worker(), worker()])

const cjk = /[\u3400-\u9fff]/
const stats = { total: routes.length, ok: 0, client: 0, server: 0, noChinese: [] }
for (const [r, v] of Object.entries(results)) {
  if (v.status === 200) stats.ok++; else if (v.status >= 400 && v.status < 500) stats.client++; else stats.server++
  if (v.error && !cjk.test(v.error) && /[A-Za-z]{4,}/.test(v.error)) stats.noChinese.push(r)
}
console.log(`共 ${stats.total} 條 GET：200=${stats.ok}、4xx=${stats.client}、5xx/失敗=${stats.server}；非中文錯誤訊息=${stats.noChinese.length}`)

if (mode === 'snapshot') {
  fs.writeFileSync(file, JSON.stringify(results, null, 1))
  console.log('基準已存到', file)
  process.exit(stats.server || stats.noChinese.length ? 1 : 0)
}
const base = JSON.parse(fs.readFileSync(file, 'utf8'))
let diff = 0
for (const r of new Set([...Object.keys(base), ...Object.keys(results)])) {
  const a = base[r], b = results[r]
  if (!a || !b) { diff++; console.log('✘', r, a ? '（現在不存在）' : '（新增）'); continue }
  if (a.status !== b.status || a.error !== b.error || a.shape !== b.shape) {
    diff++; console.log('✘', r, `\n   基準 ${a.status} ${a.error ?? ''} [${a.shape}]\n   現在 ${b.status} ${b.error ?? ''} [${b.shape}]`)
  }
}
console.log(diff ? `有 ${diff} 條與基準不同` : '全部與基準一致')
process.exit(diff || stats.server || stats.noChinese.length ? 1 : 0)
