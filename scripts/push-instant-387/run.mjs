// #387 即時推播喚起（trg_notify_push_wake）在「隔離 schema」裡的驗證。不碰正式資料表、不向任何真實使用者發送通知。
//
// 隔離方式：建 schema zz_push_387，放 notifications／notification_prefs／push_subscriptions／system_settings 的結構複本，
// 把 20270160 的觸發器函式（取自 migration 檔本身）套在複本上；兩處改寫：
//   · search_path 與 public. 指向複本；
//   · Vault 讀取（正式環境的網站網址與密鑰）換成固定的假網址 https://zz387.invalid 與假密鑰——
//     所以喚起請求打的是不存在的網域（DNS 失敗），不會呼叫真正的網站、也不會推播給任何人。
// net.http_get 是真正的 pg_net：請求真的進 net.http_request_queue、真的由 background worker 在「提交之後」送出，
// 所以「回滾就不會送出」「提交後多快送出」都是真實行為。測完整個 schema 丟掉、佇列裡這個假網址的殘留也清掉。
//
// 執行：npm run test:push-instant（需要 SUPABASE_DB_URL；約 1 分鐘）。--cleanup：中斷後手動清理。
import fs from 'node:fs'
import { createRequire } from 'node:module'
import crypto from 'node:crypto'
const require = createRequire(import.meta.url)
const { Client } = require('pg')

const SCHEMA = 'zz_push_387'
const MARK = 'https://zz387.invalid'
const TABLES = ['notifications', 'notification_prefs', 'push_subscriptions', 'system_settings']

function dbUrl() {
  if (process.env.SUPABASE_DB_URL) return process.env.SUPABASE_DB_URL
  try { const m = fs.readFileSync(new URL('../../.env.local', import.meta.url), 'utf8').match(/^SUPABASE_DB_URL=(.*)$/m); if (m) return m[1].trim().replace(/^"|"$/g, '') } catch { /* 沒有 */ }
  return null
}
const url = dbUrl()
if (!url) { console.error('缺少 SUPABASE_DB_URL（環境變數或 .env.local）'); process.exit(2) }

const open = async (isolated = true) => {
  const c = new Client({ connectionString: url, ssl: { rejectUnauthorized: false }, options: isolated ? `-c search_path=${SCHEMA}` : undefined })
  await c.connect()
  return c
}
const q = async (c, sql, args) => (await c.query(sql, args)).rows
const uuid = () => crypto.randomUUID()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function cleanup(admin) {
  await admin.query(`drop schema if exists ${SCHEMA} cascade`)
  await admin.query(`delete from net.http_request_queue where url like '${MARK}%'`).catch(() => {})
}
if (process.argv.includes('--cleanup')) { const a = await open(false); await cleanup(a); await a.end(); console.log('已清理'); process.exit(0) }

// ── 建立隔離環境 ──
const migration = fs.readFileSync(new URL('../../supabase/migrations/20270160_push_instant_wake.sql', import.meta.url), 'utf8')
// breakAfterFlag：在「去重旗標已設定、net.http_get 之前」注入例外（測「旗標設定之後才失敗」）
function installSql({ urlExpr = `'${MARK}'`, secretExpr = `'zz-secret'`, breakAfterFlag = false } = {}) {
  let sql = migration
    .replace(/select decrypted_secret into v_url[^\n]*\n/, `v_url := ${urlExpr};\n`)
    .replace(/select decrypted_secret into v_secret[^\n]*\n/, `v_secret := ${secretExpr};\n`)
    .replace(/set search_path = public, pg_temp/g, `set search_path = ${SCHEMA}, pg_temp`)
    .replace(/\bpublic\.(notify_push_wake|notifications)\b/g, `${SCHEMA}.$1`)
    .split(/\r?\n/).filter((l) => !/^\s*(insert into public\.schema_migrations|notify pgrst)/i.test(l) && !/^\s*revoke all on function/i.test(l)).join('\n')
  if (!sql.includes(MARK) && urlExpr === `'${MARK}'`) throw new Error('Vault 讀取沒被換掉：改寫失敗，停止（避免打到真實網站）')
  if (breakAfterFlag) {
    if (!sql.includes('perform net.http_get(')) throw new Error('找不到 net.http_get 呼叫：故障注入改寫失敗')
    // 只失敗「一次」：用 sequence 記（nextval 不隨交易／子交易回滾還原；GUC 會被子交易回滾還原，所以不能用 set_config），
    // 同交易之後的第二次插入就會正常走完喚起。測試開頭用 setval 重置。
    sql = sql.replace('perform net.http_get(', `if nextval('${SCHEMA}.zz_once') = 1 then\n      perform 1 / 0;\n    end if;\n    perform net.http_get(`)
  }
  // 禁止清單：改寫後（不含註解）不能再有指向正式 schema 的參照、Vault 讀取或 migration 登記
  const code = sql.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n')
  if (/\bvault\s*\.\s*decrypted_secrets/i.test(code) || /decrypted_secrets/i.test(code)) throw new Error('改寫後仍含 vault 讀取，停止')
  if (/\bpublic\s*\./i.test(code)) throw new Error('改寫後仍含 public. 參照，停止（避免碰到正式 schema）')
  if (/schema_migrations/i.test(code)) throw new Error('改寫後仍含 schema_migrations，停止')
  return sql
}
const admin = await open(false)
try {
  await cleanup(admin)
  await admin.query(`create schema ${SCHEMA}`)
  for (const t of TABLES) await admin.query(`create table ${SCHEMA}.${t} (like public.${t} including all)`)
  // 通知的外鍵不複製（including all 不含外鍵），所以測試可用隨機的 manager_id
  await admin.query(`create sequence ${SCHEMA}.zz_once`)
  await admin.query(installSql())
} catch (e) {
  console.error('建立隔離環境失敗：', e.message)
  await cleanup(admin).catch(() => {})
  await admin.end()
  process.exit(2)
}

// ── 測試骨架 ──
const results = []
async function test(name, fn) {
  const c = await open()
  const t0 = Date.now()
  try { await fn(c); results.push({ name, pass: true }); console.log(`  ✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`) }
  catch (e) { results.push({ name, pass: false }); console.log(`  ✗ ${name}\n      ${e.message}`) }
  finally { await c.end() }
}
const ok = (cond, msg) => { if (!cond) throw new Error(msg) }
const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}：預期 ${JSON.stringify(b)}、實際 ${JSON.stringify(a)}`) }

const subscribed = async (c) => { const m = uuid(); await c.query("insert into push_subscriptions (manager_id, endpoint, p256dh, auth) values ($1, $2, 'k', 'a')", [m, `https://push.invalid/${uuid()}`]); return m }
const ins = (c, m, n = 1) => c.query("insert into notifications (manager_id, kind, title) select $1, 'trade', 't' || g from generate_series(1, $2) g", [m, n])
const queued = async (c) => (await q(c, `select id from net.http_request_queue where url like '${MARK}%' order by id`)).map((r) => r.id)
// 以「資料庫的時鐘」為準（避免本機與資料庫時鐘不同步）：commit 之前取一次資料庫時間
const dbNow = async (c) => (await q(c, 'select clock_timestamp() t'))[0].t
// 提交後等這些請求被 worker 送出（出現在 _http_response）；回傳每個請求的「提交到送出完成」毫秒（since 是 commit 前的資料庫時間）
async function waitSent(c, ids, since, timeoutMs = 20000) {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    const rows = await q(c, 'select id, created from net._http_response where id = any($1)', [ids])
    if (rows.length === ids.length) return rows.map((r) => new Date(r.created).getTime() - new Date(since).getTime())
    await sleep(100)
  }
  throw new Error(`請求 ${ids.join(',')} 在 ${timeoutMs}ms 內沒有被送出`)
}
const responsesFor = async (c, ids) => (await q(c, 'select id from net._http_response where id = any($1)', [ids])).length

console.log('\n【#387 即時喚起（隔離 schema）】')

await test('一個要推播的通知：交易內進佇列一筆；提交後才送出', async (c) => {
  const m = await subscribed(c)
  await c.query('begin')
  await ins(c, m)
  const ids = await queued(c)
  eq(ids.length, 1, '提交前交易內的佇列')
  const other = await open()
  eq((await queued(other)).length, 0, '別的連線在提交前看不到這個請求（worker 也撈不到）')
  await other.end()
  const since = await dbNow(c)
  await c.query('commit')
  const lat = await waitSent(c, ids, since)
  ok(lat[0] >= -50, '時間不合理')
})

await test('交易回滾：沒有請求被送出、佇列清空（不誤發）', async (c) => {
  const m = await subscribed(c)
  await c.query('begin')
  await ins(c, m)
  const ids = await queued(c)
  eq(ids.length, 1, '回滾前交易內的佇列')
  await c.query('rollback')
  eq((await queued(c)).length, 0, '回滾後佇列')
  await sleep(4000)
  eq(await responsesFor(c, ids), 0, '回滾的請求不應被送出')
  eq((await q(c, 'select count(*)::int n from notifications where manager_id = $1', [m]))[0].n, 0, '通知本身也回滾')
})

await test('子交易（savepoint）回滾：只回收那一段的喚起', async (c) => {
  const m = await subscribed(c)
  await c.query('begin')
  await c.query('savepoint a')
  await ins(c, m)
  eq((await queued(c)).length, 1, '子交易內')
  await c.query('rollback to savepoint a')
  eq((await queued(c)).length, 0, '子交易回滾後佇列沒有請求')
  await ins(c, m) // 旗標（cpbl.push_wake）也跟著子交易回滾，所以這裡會重新喚起
  eq((await queued(c)).length, 1, '之後再產生通知仍會喚起')
  await c.query('rollback')
})

await test('批次：一個語句插入 50 筆（notify_many 形狀）只喚起一次', async (c) => {
  const m = await subscribed(c)
  await c.query('begin'); await ins(c, m, 50)
  eq((await queued(c)).length, 1, '50 筆一個語句')
  await c.query('rollback')
})

await test('同一個交易內 30 個語句（notify_one 形狀，例如 Waiver 結算迴圈）只喚起一次', async (c) => {
  const m = await subscribed(c)
  await c.query('begin')
  for (let i = 0; i < 30; i++) await ins(c, m)
  eq((await queued(c)).length, 1, '30 個語句一個交易')
  await c.query('rollback')
})

await test('多裝置：同一個收件人 3 個訂閱，仍只喚起一次（裝置數在發送端展開，不是喚起端）', async (c) => {
  const m = await subscribed(c)
  for (let i = 0; i < 2; i++) await c.query("insert into push_subscriptions (manager_id, endpoint, p256dh, auth) values ($1, $2, 'k', 'a')", [m, `https://push.invalid/${uuid()}`])
  await c.query('begin'); await ins(c, m)
  eq((await queued(c)).length, 1, '3 個裝置')
  await c.query('rollback')
})

await test('不需要推播：沒有訂閱／已關閉推播／已推播過 → 不喚起', async (c) => {
  const noSub = uuid()
  await c.query('begin'); await ins(c, noSub); eq((await queued(c)).length, 0, '沒有訂閱'); await c.query('rollback')
  const off = await subscribed(c)
  await c.query('insert into notification_prefs (manager_id, push_enabled) values ($1, false)', [off])
  await c.query('begin'); await ins(c, off); eq((await queued(c)).length, 0, '關閉推播'); await c.query('rollback')
  const done = await subscribed(c)
  await c.query('begin'); await c.query("insert into notifications (manager_id, kind, title, pushed_at) values ($1, 'trade', 't', now())", [done]); eq((await queued(c)).length, 0, '已推播過'); await c.query('rollback')
})

await test('停用開關 push_instant_enabled = false：不喚起；改回 true（或刪掉那一列）就恢復', async (c) => {
  const m = await subscribed(c)
  await c.query("insert into system_settings (key, value_bool) values ('push_instant_enabled', false)")
  await c.query('begin'); await ins(c, m); eq((await queued(c)).length, 0, '停用時'); await c.query('rollback')
  await c.query("update system_settings set value_bool = true where key = 'push_instant_enabled'")
  await c.query('begin'); await ins(c, m); eq((await queued(c)).length, 1, '改回開啟'); await c.query('rollback')
  await c.query("delete from system_settings where key = 'push_instant_enabled'")
  await c.query('begin'); await ins(c, m); eq((await queued(c)).length, 1, '沒有這一列＝開啟'); await c.query('rollback')
})

await test('喚起失敗（Vault 沒設定／pg_net 例外）：被吞掉，業務交易照常提交、通知照常寫入', async (c) => {
  const m = await subscribed(c)
  for (const [label, urlExpr] of [['Vault 沒設定（url 為 null）', 'null::text'], ['函式內例外（除以零）', `(1/0)::text`]]) {
    await admin.query(installSql({ urlExpr }))
    await c.query('begin')
    await ins(c, m)
    eq((await queued(c)).length, 0, `${label}：不進佇列`)
    await c.query('commit') // 不能因為喚起失敗而讓提交失敗
  }
  eq((await q(c, 'select count(*)::int n from notifications where manager_id = $1', [m]))[0].n, 2, '兩次的通知都已寫入')
  await admin.query(installSql()) // 還原
})

await test('旗標已設定之後才失敗（set_config 之後、net.http_get 之前例外）：被吞掉，提交與通知照常；旗標隨子交易回滾，同交易之後仍會重試喚起', async (c) => {
  const m = await subscribed(c)
  await admin.query(installSql({ breakAfterFlag: true }))
  try {
    await c.query(`select setval('${SCHEMA}.zz_once', 1, false)`) // 下一個 nextval 是 1 → 第一次喚起失敗，之後都成功
    await c.query('begin')
    await ins(c, m)
    eq((await queued(c)).length, 0, '第一次：例外發生，不進佇列')
    eq((await q(c, "select current_setting('cpbl.push_wake', true) v"))[0].v || '', '', '旗標隨內層區塊（子交易）回滾，沒有殘留')
    await ins(c, m) // 旗標沒殘留、故障只發生一次 → 第二次會重新走完喚起流程
    const ids = await queued(c)
    eq(ids.length, 1, '第二次：同一交易內重試喚起，進佇列 1 筆')
    const since = await dbNow(c)
    await c.query('commit') // 第一次的失敗不能讓提交失敗
    eq((await q(c, 'select count(*)::int n from notifications where manager_id = $1', [m]))[0].n, 2, '通知都已寫入')
    await waitSent(c, ids, since) // 提交後這次喚起真的被送出
  } finally {
    await c.query('rollback').catch(() => {}) // 斷言失敗時先結束交易，否則還原函式會被它擋住
    await admin.query(installSql()) // 還原
  }
})

await test('併發：10 個交易同時各產生通知（每個 20 筆）→ 恰好 10 個喚起（每個交易一次，不是每筆通知一次）；全部送出', async (c) => {
  const m = await subscribed(c)
  const conns = []
  try {
    // 連線建立也在 try 裡：部分失敗時已建立的連線一樣會在 finally 關閉
    for (let i = 0; i < 10; i++) conns.push(await open())
    await Promise.all(conns.map((x) => x.query('begin')))
    await Promise.all(conns.map((x) => ins(x, m, 20)))
    const own = await Promise.all(conns.map((x) => queued(x))) // 各交易只看得到自己還沒提交的那一筆
    for (const ids of own) eq(ids.length, 1, '每個交易自己的佇列')
    const since = await dbNow(c)
    await Promise.all(conns.map((x) => x.query('commit')))
    const ids = own.flat()
    eq(new Set(ids).size, 10, '10 個不同的請求')
    await waitSent(c, ids, since)
  } finally {
    await Promise.all(conns.map((x) => x.end().catch(() => {}))) // 中途斷言失敗也要關連線（未提交的交易隨連線關閉而回滾）
  }
})

// ── 提交到「請求送出完成」的延遲樣本（隔離環境、DNS 失敗的假網址；量的是 pg_net 從提交到 worker 送出的時間） ──
const SAMPLES = Number(process.env.SAMPLES || 20)
const latencies = []
await test(`延遲樣本 ${SAMPLES} 筆：提交 → pg_net worker 送出請求`, async (c) => {
  const m = await subscribed(c)
  for (let i = 0; i < SAMPLES; i++) {
    await c.query('begin'); await ins(c, m)
    const ids = await queued(c)
    eq(ids.length, 1, `第 ${i + 1} 筆樣本的佇列請求數`)
    const since = await dbNow(c)
    await c.query('commit')
    const [ms] = await waitSent(c, ids, since)
    ok(Number.isFinite(ms), `第 ${i + 1} 筆樣本延遲不是有限數值：${ms}`)
    latencies.push(Math.max(0, ms))
    await sleep(300)
  }
})
if (latencies.length) {
  const s = [...latencies].sort((a, b) => a - b)
  const pct = (p) => s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]
  console.log(`\n  提交 → 請求送出（含 DNS 失敗回應）：樣本 ${s.length}、p50 ${pct(0.5)}ms、p95 ${pct(0.95)}ms、max ${s[s.length - 1]}ms`)
}

let cleanupFailed = false
await cleanup(admin).catch((e) => { cleanupFailed = true; console.error('清理失敗：', e.message) })
if (!cleanupFailed) {
  const left = (await q(admin, `select (select count(*)::int from pg_namespace where nspname = '${SCHEMA}') s, (select count(*)::int from net.http_request_queue where url like '${MARK}%') queued`))[0]
  if (left.s !== 0 || left.queued !== 0) { cleanupFailed = true; console.error(`清理後仍有殘留：schema ${left.s}、佇列 ${left.queued}`) }
}
await admin.end()
const failed = results.filter((r) => !r.pass).length
console.log(`\n通過 ${results.length - failed}、失敗 ${failed}${cleanupFailed ? '（清理失敗：請執行 npm run test:push-instant -- --cleanup）' : '（隔離 schema 已刪除、佇列殘留 0）'}`)
process.exit(failed || cleanupFailed ? 1 : 0)
