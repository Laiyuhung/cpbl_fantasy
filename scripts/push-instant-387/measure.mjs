// #387 端對端延遲量測（正式庫上的觸發器 → 網站端點 → 認領）。需要先套用 20270160，且網站端點可達。
//
// 安全：
//   · 通知收件人是「測試帳號」（--manager，必須是 ZZ 開頭的帳號名）；只替它建一個假訂閱，端點是 https://measure387.invalid/...（DNS 失敗，不會有真人收到），測完刪掉。
//   · 只寫這個測試帳號的 notifications（用 notify_one，和網站 API 走同一條路）；測完刪掉這些通知。
//   · 其他人的未推播通知若剛好在這段時間被同一次 flush 認領，是正常行為（和平常一樣會被推播）；腳本不會替他們製造任何通知。
//   · 不切換任何正式環境的開關（總開關、維護模式…）。
//
// 量的是：交易提交（資料庫時間）→ 通知被 claim_pending_pushes 認領（notifications.pushed_at）。
//   認領發生在「開始向 Web Push 服務發送」之前，所以這就是 issue 要的「提交到伺服器開始發送」的延遲（不含手機端顯示）。
// 兩條路徑各 N 筆：api＝單筆 notify_one（網站 API 發通知的路）、batch＝一次 notify_many 多筆（資料庫排程批次結算的路）。
//   另外量 baseline：停用即時流程（push_instant_enabled=false）時，只靠每分鐘排程的延遲——這需要切換開關，預設不做（--baseline 才做，且只在你明確要求時）。
//
// 執行：node scripts/push-instant-387/measure.mjs --manager=<ZZ 測試帳號的 manager_id> [--n=20]
import fs from 'node:fs'
import { createRequire } from 'node:module'
import crypto from 'node:crypto'
const require = createRequire(import.meta.url)
const { Client } = require('pg')

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=')[1] ?? d
const MANAGER = arg('manager', null)
const N = Number(arg('n', 20))
function dbUrl() {
  if (process.env.SUPABASE_DB_URL) return process.env.SUPABASE_DB_URL
  try { const m = fs.readFileSync(new URL('../../.env.local', import.meta.url), 'utf8').match(/^SUPABASE_DB_URL=(.*)$/m); if (m) return m[1].trim().replace(/^"|"$/g, '') } catch { /* 沒有 */ }
  return null
}
if (!MANAGER || !dbUrl()) { console.error('用法：SUPABASE_DB_URL=… node scripts/push-instant-387/measure.mjs --manager=<ZZ 測試帳號 manager_id> [--n=20]'); process.exit(2) }

const c = new Client({ connectionString: dbUrl(), ssl: { rejectUnauthorized: false } })
await c.connect()
const q = async (s, a) => (await c.query(s, a)).rows
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const who = (await q('select name from managers where manager_id = $1', [MANAGER]))[0]
if (!who || !/^zz/i.test(who.name)) { console.error(`拒絕執行：${MANAGER} 不是 ZZ 開頭的測試帳號（${who?.name ?? '找不到'}）`); process.exit(2) }
const trig = (await q("select 1 from pg_trigger where tgrelid = 'public.notifications'::regclass and tgname = 'trg_notify_push_wake' and not tgisinternal")).length
if (!trig) { console.error('正式庫還沒有 trg_notify_push_wake（20270160 尚未套用）'); process.exit(2) }

const endpoint = `https://measure387.invalid/${crypto.randomUUID()}`
const tag = `measure387:${crypto.randomUUID()}`
await c.query("insert into push_subscriptions (manager_id, endpoint, p256dh, auth) values ($1, $2, 'k', 'a')", [MANAGER, endpoint])

async function waitClaimed(ids, timeoutMs = 90000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const rows = await q('select id, created_at, pushed_at from notifications where id = any($1)', [ids])
    if (rows.length === ids.length && rows.every((r) => r.pushed_at)) return rows
    await sleep(100)
  }
  const rows = await q('select id, pushed_at from notifications where id = any($1)', [ids])
  return rows.map((r) => ({ ...r, timedOut: !r.pushed_at }))
}
const pct = (arr, p) => { const s = [...arr].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] }

const out = { api: [], batch: [] }
try {
  for (const path of ['api', 'batch']) {
    for (let i = 0; i < N; i++) {
      const dedupe = `${tag}:${path}:${i}`
      const t0 = (await q('select clock_timestamp() t'))[0].t
      if (path === 'api') {
        await c.query("select notify_one($1, null, 'system', $2, $3, '/notifications', $4)", [MANAGER, `量測 ${path} ${i}`, '測試通知（#387 量測）', dedupe])
      } else {
        const rows = Array.from({ length: 5 }, (_, k) => ({ manager: MANAGER, league: null, kind: 'system', title: `量測 batch ${i}.${k}`, body: '測試通知（#387 量測）', link: '/notifications', dedupe: `${dedupe}:${k}` }))
        await c.query('select notify_many($1::jsonb)', [JSON.stringify(rows)])
      }
      const ids = (await q('select id from notifications where manager_id = $1 and dedupe_key like $2', [MANAGER, `${dedupe}%`])).map((r) => r.id)
      const rows = await waitClaimed(ids)
      for (const r of rows) {
        if (r.timedOut) { out[path].push(null); continue }
        out[path].push(new Date(r.pushed_at).getTime() - new Date(t0).getTime())
      }
      await sleep(1500) // 樣本之間隔開，避免互相合併
    }
  }
} finally {
  await c.query('delete from notifications where manager_id = $1 and dedupe_key like $2', [MANAGER, `${tag}%`])
  await c.query('delete from push_subscriptions where endpoint = $1', [endpoint])
  await c.end()
}
console.log('\n【提交 → 被認領（開始發送前）延遲；毫秒】')
for (const [k, label] of [['api', '網站 API 路徑（notify_one，單筆）'], ['batch', '資料庫批次路徑（notify_many，一次 5 筆）']]) {
  const ok = out[k].filter((x) => x !== null), lost = out[k].length - ok.length
  console.log(`  ${label}：樣本 ${out[k].length}（逾時未認領 ${lost}）、p50 ${pct(ok, 0.5)}、p95 ${pct(ok, 0.95)}、max ${Math.max(...ok)}`)
}
