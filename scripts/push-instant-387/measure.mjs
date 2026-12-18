// #387 端對端延遲量測（正式庫上的觸發器 → 網站端點 → 認領）。需要先套用 20270160，且網站端點可達。
//
// 安全（從根本避免「發到真實裝置」，而不是靠「先檢查再量」）：
//   · 量測用的收件人是腳本「臨時建立」的專用帳號（名稱 ZZ-measure387-<隨機>，沒有密碼、沒有信箱）：沒有任何人能登入它，
//     所以不可能有人在這個帳號上開啟推播／新增真實訂閱；不依賴任何既有帳號。量完整個帳號刪除，
//     它的通知與推播訂閱隨外鍵（on delete cascade）一起刪掉。
//   · 這個帳號只有一個假訂閱，端點是 https://measure387.invalid/<隨機>（DNS 失敗，不會有真人收到）。
//     每一輪仍會確認訂閱恰好只有那一個、端點就是我們建的；不符就立刻中止（正常情況下不可能發生，只是額外保險）。
//   · 其他人的未推播通知若剛好在這段時間被同一次 flush 認領，是正常行為（和平常一樣會被推播）；腳本不會替他們製造任何通知。
//   · 不切換任何正式環境的開關（總開關、維護模式…）。
//
// 量的是：「呼叫 notify_one／notify_many 之前」取的資料庫時間（t0，含一次資料庫往返與交易提交本身）→ 通知被 claim_pending_pushes 認領（notifications.pushed_at）。
//   也就是「通知函式呼叫前至認領的延遲」。認領之後才查訂閱、偏好並分批發送，所以它不是每一筆實際送出的時間；不含手機端顯示。
// 兩條路徑各 N 筆：api＝單筆 notify_one（網站 API 發通知的路）、batch＝一次 notify_many 5 筆（資料庫批次結算的路）。
//
// 執行：SUPABASE_DB_URL=… node scripts/push-instant-387/measure.mjs [--n=20]
import fs from 'node:fs'
import { createRequire } from 'node:module'
import crypto from 'node:crypto'
const require = createRequire(import.meta.url)
const { Client } = require('pg')

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=')[1] ?? d
const N = Number(arg('n', 20))
function dbUrl() {
  if (process.env.SUPABASE_DB_URL) return process.env.SUPABASE_DB_URL
  try { const m = fs.readFileSync(new URL('../../.env.local', import.meta.url), 'utf8').match(/^SUPABASE_DB_URL=(.*)$/m); if (m) return m[1].trim().replace(/^"|"$/g, '') } catch { /* 沒有 */ }
  return null
}
if (!dbUrl() || !Number.isInteger(N) || N < 1) { console.error('用法：SUPABASE_DB_URL=… node scripts/push-instant-387/measure.mjs [--n=20]'); process.exit(2) }

const c = new Client({ connectionString: dbUrl(), ssl: { rejectUnauthorized: false } })
await c.connect()
const q = async (s, a) => (await c.query(s, a)).rows
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const trig = (await q("select 1 from pg_trigger where tgrelid = 'public.notifications'::regclass and tgname = 'trg_notify_push_wake' and not tgisinternal")).length
if (!trig) { console.error('正式庫還沒有 trg_notify_push_wake（20270160 尚未套用）'); await c.end(); process.exit(2) }

const run = crypto.randomUUID()
const name = `ZZ-measure387-${run.slice(0, 8)}`
const endpoint = `https://measure387.invalid/${run}`
const tag = `measure387:${run}`
let MANAGER = null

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
let exitCode = 0
try {
  // 專用帳號：沒有密碼、沒有信箱 → 沒人能登入；有 manager_id 才能掛通知與訂閱
  MANAGER = (await q('insert into managers (name) values ($1) returning manager_id', [name]))[0].manager_id
  await c.query("insert into push_subscriptions (manager_id, endpoint, p256dh, auth) values ($1, $2, 'k', 'a')", [MANAGER, endpoint])

  for (const path of ['api', 'batch']) {
    for (let i = 0; i < N; i++) {
      // 額外保險：帳號底下只能有我們建的那一個假訂閱
      const subs = await q('select endpoint from push_subscriptions where manager_id = $1', [MANAGER])
      if (subs.length !== 1 || subs[0].endpoint !== endpoint) throw new Error(`量測中止：訂閱不是預期的那一個假訂閱（${subs.length} 個）`)
      const dedupe = `${tag}:${path}:${i}`
      const t0 = (await q('select clock_timestamp() t'))[0].t
      if (path === 'api') {
        await c.query("select notify_one($1, null, 'system', $2, $3, '/notifications', $4)", [MANAGER, `量測 ${path} ${i}`, '測試通知（#387 量測）', dedupe])
      } else {
        const rows = Array.from({ length: 5 }, (_, k) => ({ manager: MANAGER, league: null, kind: 'system', title: `量測 batch ${i}.${k}`, body: '測試通知（#387 量測）', link: '/notifications', dedupe: `${dedupe}:${k}` }))
        await c.query('select notify_many($1::jsonb)', [JSON.stringify(rows)])
      }
      const ids = (await q('select id from notifications where manager_id = $1 and dedupe_key like $2', [MANAGER, `${dedupe}%`])).map((r) => r.id)
      const expected = path === 'api' ? 1 : 5
      if (ids.length !== expected) throw new Error(`量測失敗：${path} 第 ${i} 次應產生 ${expected} 筆通知，實際 ${ids.length}（總開關關閉或被去重？）`)
      const rows = await waitClaimed(ids)
      for (const r of rows) out[path].push(r.timedOut ? null : new Date(r.pushed_at).getTime() - new Date(t0).getTime())
      await sleep(1500) // 樣本之間隔開，避免互相合併
    }
  }
  if (out.api.length !== N || out.batch.length !== 5 * N) throw new Error(`樣本數不符：api ${out.api.length}（預期 ${N}）、batch ${out.batch.length}（預期 ${5 * N}）`)
} catch (e) {
  console.error(e.message)
  exitCode = 1
} finally {
  // 刪掉專用帳號：通知與推播訂閱隨外鍵一起刪（cascade）。只動這個臨時帳號。
  if (MANAGER) {
    await c.query('delete from managers where manager_id = $1 and name = $2', [MANAGER, name]).catch((e) => { console.error('清理帳號失敗：', e.message); exitCode = 1 })
    const left = (await q('select (select count(*)::int from notifications where manager_id = $1) n, (select count(*)::int from push_subscriptions where manager_id = $1) s, (select count(*)::int from managers where manager_id = $1) m', [MANAGER]).catch(() => [{ n: '?', s: '?', m: '?' }]))[0]
    console.log(`清理後殘留：通知 ${left.n}、訂閱 ${left.s}、帳號 ${left.m}`)
    if (left.n !== 0 || left.s !== 0 || left.m !== 0) exitCode = 1
  }
  await c.end()
}
if (exitCode === 0) {
  console.log('\n【呼叫通知函式前（資料庫時間）→ 被認領（開始發送前）延遲；毫秒】')
  for (const [k, label] of [['api', '網站 API 路徑（notify_one，單筆）'], ['batch', '資料庫批次路徑（notify_many，一次 5 筆）']]) {
    const ok = out[k].filter((x) => x !== null), lost = out[k].length - ok.length
    console.log(`  ${label}：樣本 ${out[k].length}（逾時未認領 ${lost}）、p50 ${pct(ok, 0.5)}、p95 ${pct(ok, 0.95)}、max ${Math.max(...ok)}`)
  }
}
process.exit(exitCode)
