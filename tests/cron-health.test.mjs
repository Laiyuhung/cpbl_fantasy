import test from 'node:test'
import assert from 'node:assert/strict'
import { cronJobStatus, cronOverall, criticalCronSnapshot, CRITICAL_CRON_NAMES } from '../src/lib/shared/cronHealth.js'

test('停用的排程不論紀錄都是 disabled', () => {
  assert.equal(cronJobStatus({ active: false, last_status: 'failed', last_success_at: null }), 'disabled')
})

test('最近一次執行失敗 → failing', () => {
  assert.equal(cronJobStatus({ active: true, last_status: 'failed', last_success_at: '2027-01-01T00:00:00Z' }), 'failing')
})

test('pg_cron 顯示成功，但 SQL 包裝函式回 ok:false → failing', () => {
  const job = { active: true, last_status: 'succeeded', last_success_at: '2027-01-01T00:00:00Z', business_last_ok: false }
  assert.equal(cronJobStatus(job), 'failing')
  assert.equal(cronOverall([job]), 'degraded')
})

test('SQL 包裝函式後來成功 → 恢復正常；停用仍優先顯示 disabled', () => {
  const job = { active: true, last_status: 'succeeded', last_success_at: '2027-01-02T00:00:00Z', business_last_ok: true }
  assert.equal(cronJobStatus(job), 'ok')
  assert.equal(cronJobStatus({ ...job, active: false, business_last_ok: false }), 'disabled')
})

test('失敗之後又成功了（最近一次是 succeeded）→ ok', () => {
  assert.equal(cronJobStatus({ active: true, last_status: 'succeeded', last_success_at: '2027-01-01T00:00:00Z' }), 'ok')
})

test('沒有任何成功紀錄 → stale', () => {
  assert.equal(cronJobStatus({ active: true, last_status: null, last_success_at: null }), 'stale')
})

test('整體：只有 failing 會是 degraded，stale 不會（避免監控誤報）', () => {
  const ok = { active: true, last_status: 'succeeded', last_success_at: 'x' }
  const stale = { active: true, last_status: null, last_success_at: null }
  const failing = { active: true, last_status: 'failed', last_success_at: 'x' }
  assert.equal(cronOverall([ok, stale]), 'ok')
  assert.equal(cronOverall([ok, failing]), 'degraded')
  assert.equal(cronOverall([]), 'ok')
})

test('公開快照列出每個關鍵排程的最後成功時間，缺少的排程明確標 missing', () => {
  const date = '2027-01-02T00:00:00Z'
  const snapshot = criticalCronSnapshot([{ jobname: 'cpbl-live-tick', active: true, last_status: 'succeeded', last_success_at: date }])
  assert.equal(snapshot.length, CRITICAL_CRON_NAMES.length)
  assert.deepEqual(snapshot[0], { jobname: 'cpbl-live-tick', status: 'ok', last_success_at: date })
  assert.deepEqual(snapshot.find((j) => j.jobname === 'matchup-rollover'), { jobname: 'matchup-rollover', status: 'missing', last_success_at: null })
  assert.equal(Object.hasOwn(snapshot[0], 'business_last_error'), false)
})

test('排程說明：關鍵排程都有說明，分組合法，沒登記的排程回 null', async () => {
  const { cronJobInfo, CRON_JOB_INFO, CRON_GROUPS } = await import('../src/lib/shared/cronJobInfo.js')
  const groups = new Set(CRON_GROUPS.map((g) => g.key))
  for (const name of CRITICAL_CRON_NAMES) assert.ok(cronJobInfo(name), `${name} 缺說明`)
  for (const [name, info] of Object.entries(CRON_JOB_INFO)) {
    assert.ok(groups.has(info.group), `${name} 的分組不存在`)
    for (const k of ['title', 'when', 'what', 'ifFails']) assert.ok(info[k], `${name} 缺 ${k}`)
  }
  assert.equal(cronJobInfo('no-such-job'), null)
  assert.equal(cronJobInfo('toString'), null)
})

// ── 說明文字對照資料庫的排程定義（寫錯時間或漏補說明要失敗）──
// 從 supabase/baseline 與 supabase/migrations 依檔名順序模擬 cron.schedule／cron.unschedule，得到「目前有哪些排程、最後一次的 cron 表示法」。
// RETIRED：解析得到（有 cron.schedule 字面值）、但實際上已不存在的排程，而且必須是「在指定函式內自己 unschedule」的那一種（解析模擬不到）。
// 目前只有 cpbl-backfill-one：補完後由 cpbl_backfill_tick() 自己停掉。
// 用 do $$ ... perform cron.unschedule(X); perform cron.schedule(X, ...) $$ 先取消再重排的現存排程不算，不能放進來——現存排程請補說明。
// 被迴圈式 unschedule、或當初是手動建立又手動刪掉的舊排程，解析結果本來就沒有它，也不需要列進來。
const RETIRED = {
  'cpbl-backfill-one': { file: 'supabase/migrations/20261205_cpbl_backfill_cron.sql', fn: 'cpbl_backfill_tick' },
}

// 取出 create function 本體（從 create 到第一個 $$; 或 $function$;），不含同一個檔案裡其他函式與 do 區塊
async function functionBody(file, fn) {
  const fs = await import('node:fs')
  const text = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.replace(/--.*$/, '')).join('\n')
  const start = text.search(new RegExp(String.raw`create\s+or\s+replace\s+function\s+public\.${fn}\s*\(`, 'i'))
  if (start < 0) return null
  const rest = text.slice(start)
  const end = rest.search(/\$(?:function)?\$\s*;/)
  return end < 0 ? rest : rest.slice(0, end)
}

async function scheduledInSql() {
  const fs = await import('node:fs')
  const path = await import('node:path')
  const files = [
    ...fs.readdirSync('supabase/baseline').filter((f) => f.endsWith('.sql')).sort().map((f) => path.join('supabase/baseline', f)),
    ...fs.readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort().map((f) => path.join('supabase/migrations', f)),
  ]
  const current = new Map() // 名稱 → 最後一次的 cron 表示法
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8').split(/\r?\n/).map((l) => l.replace(/--.*$/, '')).join('\n')
    const events = []
    for (const m of text.matchAll(/cron\.schedule\(\s*'([^']+)'\s*,\s*'([^']+)'/g)) events.push({ at: m.index, name: m[1], expr: m[2] })
    for (const m of text.matchAll(/cron\.unschedule\(\s*'([^']+)'\s*\)/g)) events.push({ at: m.index, name: m[1], expr: null })
    events.sort((a, b) => a.at - b.at)
    for (const e of events) { if (e.expr) current.set(e.name, e.expr); else current.delete(e.name) }
  }
  return current
}

test('排程說明：資料庫裡每個排程都有說明（或明確列為已合併的舊排程）', async () => {
  const { cronJobInfo } = await import('../src/lib/shared/cronJobInfo.js')
  const current = await scheduledInSql()
  assert.ok(current.size >= 15, `只解析到 ${current.size} 個排程，解析方式可能壞了`)
  for (const [n, { file, fn }] of Object.entries(RETIRED)) {
    assert.ok(current.has(n), `RETIRED 裡的 ${n} 已不在 SQL 排程中，請從清單移除`)
    const body = await functionBody(file, fn)
    const own = new RegExp(String.raw`perform\s+cron\.unschedule\(\s*'${n}'\s*\)`, 'i')
    assert.ok(body && own.test(body), `RETIRED 的 ${n} 必須是在函式 ${fn} 內自行 unschedule 的排程；現存排程請補說明，不要放進 RETIRED`)
  }
  const missing = [...current.keys()].filter((n) => !cronJobInfo(n) && !Object.hasOwn(RETIRED, n))
  assert.deepEqual(missing, [], `這些排程在資料庫有定義但 cronJobInfo.js 沒說明：${missing.join(', ')}`)
})

test('排程說明：每天固定時間的排程，說明裡的時間等於 UTC 換算成台灣時間', async () => {
  const { cronJobInfo } = await import('../src/lib/shared/cronJobInfo.js')
  const current = await scheduledInSql()
  let checked = 0
  for (const [name, expr] of current) {
    const m = /^(\d{1,2}) (\d{1,2}) \* \* \*$/.exec(expr)
    const info = cronJobInfo(name)
    if (!m || !info) continue
    const tw = (Number(m[2]) + 8) % 24
    const hhmm = `${String(tw).padStart(2, '0')}:${String(Number(m[1])).padStart(2, '0')}`
    assert.ok(info.when.includes(hhmm), `${name}：資料庫是 ${expr}（UTC）＝台灣 ${hhmm}，但說明寫「${info.when}」`)
    checked++
  }
  assert.ok(checked >= 5, `只比對了 ${checked} 個每天固定時間的排程，解析方式可能壞了`)
})
