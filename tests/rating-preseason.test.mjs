import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { evaluateChecks, renderReport, exitCodeOf, REQUIRED_MIGRATIONS, ENABLE_SQL, DISABLE_SQL, EXPECTED_SCHEDULE } from '../scripts/lib/rating-preseason-core.mjs'
import { collectFacts, SQL as FACTS_SQL } from '../scripts/lib/rating-preseason-facts.mjs'
import { WEEKLY_STAT_COLUMNS, RATING_SEASON_START } from '../src/lib/shared/ratingInputs.js'

// 啟用前檢查（#498）的判定邏輯：事實 → 通過／未通過。純函式，不連資料庫。

const good = () => ({
  today: '2026-12-29',
  migrations: [...REQUIRED_MIGRATIONS, '20270001_other'],
  tables: { manager_ratings: true, manager_rating_history: true },
  historyColumns: [
    { column_name: 'lsi_multiplier', is_nullable: 'NO', column_default: '1' },
    { column_name: 'anchor_pull', is_nullable: 'NO', column_default: '0' },
  ],
  rls: { manager_ratings: true, manager_rating_history: true },
  publicGrants: 0,
  funcPriv: { applyReplay: { service_role: true, anon: false, authenticated: false }, tick: { service_role: false }, triggerFn: { service_role: false } },
  cron: { jobname: 'rating-settle', schedule: EXPECTED_SCHEDULE, active: true },
  triggerExists: true,
  ratingEnabled: null,
  testLeagueCount: 4,
  historyBeforeEpoch: 0,
  ratingsCount: 0,
  historyCount: 0,
  ratingsSum: 0,
  vault: { cpbl_app_url: true, cpbl_cron_secret: true },
  viewColumns: [...WEEKLY_STAT_COLUMNS, 'something_else'],
  recentRuns: { n: 3, failed: 0, last: '2026-12-29 01:10' },
})
const by = (checks) => Object.fromEntries(checks.map((c) => [c.id, c.status]))

test('全部正常：沒有未通過項目，結束碼 0；開關關閉是「通過」；賽季起始日與測試聯盟是資訊', () => {
  const checks = evaluateChecks(good())
  assert.equal(exitCodeOf(checks), 0)
  const s = by(checks)
  assert.equal(checks.filter((c) => c.status === 'fail').length, 0)
  assert.equal(s.flag, 'pass')
  assert.equal(s['season-start'], 'info')
  assert.equal(s['test-league'], 'info')
  assert.equal(s['ratings-empty'], 'pass')
})

// 每一項檢查各自會失敗：改壞一個事實，只有對應的項目變成 fail
const breakers = {
  migrations: (f) => { f.migrations = f.migrations.filter((v) => v !== '20270170_rating_history_skill_columns') },
  tables: (f) => { f.tables.manager_rating_history = false },
  columns: (f) => { f.historyColumns = f.historyColumns.filter((c) => c.column_name !== 'anchor_pull') },
  'columns-default': (f) => { f.historyColumns[0].column_default = '0' },
  'columns-null': (f) => { f.historyColumns[1].is_nullable = 'YES' },
  rls: (f) => { f.rls.manager_ratings = false },
  grants: (f) => { f.publicGrants = 1 },
  'func-apply': (f) => { f.funcPriv.applyReplay.authenticated = true },
  'func-apply-anon': (f) => { f.funcPriv.applyReplay.anon = true },
  'func-apply-service': (f) => { f.funcPriv.applyReplay.service_role = false },
  'func-owner-only': (f) => { f.funcPriv.tick.service_role = true },
  cron: (f) => { f.cron = null },
  'cron-inactive': (f) => { f.cron.active = false },
  'cron-schedule': (f) => { f.cron.schedule = '*/15 * * * *' },
  trigger: (f) => { f.triggerExists = false },
  vault: (f) => { f.vault.cpbl_cron_secret = false },
  'view-columns': (f) => { f.viewColumns = f.viewColumns.filter((c) => c !== 'week_type') },
  'history-epoch': (f) => { f.historyBeforeEpoch = 3 },
  runs: (f) => { f.recentRuns = { n: 5, failed: 1, last: '2026-12-29 01:10' } },
}
const idOf = { 'columns-default': 'columns', 'columns-null': 'columns', 'func-apply-anon': 'func-apply', 'func-apply-service': 'func-apply', 'cron-inactive': 'cron', 'cron-schedule': 'cron' }
for (const [name, brk] of Object.entries(breakers)) {
  test(`會抓到：${name}`, () => {
    const f = good()
    brk(f)
    const checks = evaluateChecks(f)
    const id = idOf[name] ?? name
    assert.equal(by(checks)[id], 'fail', `${id} 應該未通過`)
    assert.equal(exitCodeOf(checks), 1)
    // 其他項目不受影響（沒有連帶誤判）
    for (const c of checks) if (c.id !== id) assert.notEqual(c.status, 'fail', `${c.id} 不該因為 ${name} 失敗`)
  })
}

test('注意事項（不擋開啟）：沒有測試聯盟、積分表不是空的、沒有排程紀錄、賽季還沒開始就已開啟', () => {
  let f = good()
  f.testLeagueCount = 0
  assert.equal(by(evaluateChecks(f))['test-league'], 'warn')
  f = good()
  f.ratingsCount = 12
  f.historyCount = 30
  f.ratingsSum = 6000
  assert.equal(by(evaluateChecks(f))['ratings-empty'], 'warn')
  f.ratingEnabled = true
  assert.equal(by(evaluateChecks(f))['ratings-empty'], 'info')
  f = good()
  f.recentRuns = { n: 0, failed: 0, last: null }
  assert.equal(by(evaluateChecks(f)).runs, 'warn')
  assert.equal(exitCodeOf(evaluateChecks(f)), 0)
  f = good()
  f.ratingEnabled = true
  assert.equal(by(evaluateChecks(f)).flag, 'warn', '賽季還沒開始就開啟')
  f.today = '2027-03-01'
  assert.equal(by(evaluateChecks(f)).flag, 'info', '賽季開始後開啟')
  f.ratingEnabled = false
  assert.equal(by(evaluateChecks(f)).flag, 'pass')
})

test('賽季起始日常數必須是 2027-01-01 以後的日期', () => {
  assert.equal(by(evaluateChecks(good(), { seasonStart: '2026-06-01' }))['season-start'], 'fail')
  assert.equal(by(evaluateChecks(good(), { seasonStart: '2027/01/01' }))['season-start'], 'fail')
  assert.equal(by(evaluateChecks(good(), { seasonStart: RATING_SEASON_START }))['season-start'], 'info')
  assert.equal(by(evaluateChecks(good(), { seasonStart: '2028-02-26' }))['season-start'], 'info')
})

test('歷史表起算日：可覆寫的 epoch 會寫進標題', () => {
  const c = evaluateChecks(good(), { epoch: '2028-01-01' }).find((x) => x.id === 'history-epoch')
  assert.match(c.title, /2028-01-01/)
})

test('報告：清單式、含開啟與停用的 SQL、結論；有未通過時明說不要開啟', () => {
  const ok = renderReport(evaluateChecks(good()), { today: '2026-12-29' })
  assert.match(ok, /^# 積分系統啟用前檢查（2026-12-29）/)
  assert.match(ok, /- \[x\] \*\*通過\*\*：所有積分 migration 已套用並登記/)
  assert.match(ok, /\*\*結論：沒有未通過項目。\*\*/)
  assert.ok(ok.includes(ENABLE_SQL) && ok.includes(DISABLE_SQL))
  assert.match(ok, /rating_enabled', true/)
  const f = good()
  f.vault.cpbl_app_url = false
  const bad = renderReport(evaluateChecks(f), { today: '2026-12-29' })
  assert.match(bad, /- \[ \] \*\*未通過\*\*：Vault/)
  assert.match(bad, /\*\*結論：有 1 項未通過，請不要開啟開關。\*\*/)
  assert.match(bad, /缺少：cpbl_app_url/)
})

test('必要的 migration 清單與 supabase/migrations 內的積分 migration 同步（新增積分 migration 時要加進清單與 #498）', () => {
  const files = fs.readdirSync(new URL('../supabase/migrations/', import.meta.url)).filter((n) => /rating|test_league_inherit/.test(n)).map((n) => n.replace(/\.sql$/, ''))
  assert.deepEqual([...files].sort(), [...REQUIRED_MIGRATIONS].sort())
})

test('腳本只讀：唯讀交易、結束 rollback、不印連線字串、exit code 契約', () => {
  const src = fs.readFileSync(new URL('../scripts/rating-preseason-check.mjs', import.meta.url), 'utf8')
  const code = src.replace(/^\s*\/\/.*$/gm, '') // 註解不算（註解裡也會提到 begin read only）
  assert.match(code, /client\.query\('begin read only'\)/)
  assert.match(code, /client\.query\('rollback'\)/)
  assert.ok(code.indexOf("client.query('begin read only')") < code.indexOf('collectFacts(async'), '先進入唯讀交易、再查詢')
  assert.doesNotMatch(code, /decrypted_secret/, '不讀 Vault 的內容（註解不算）')
  assert.doesNotMatch(src, /console\.\w+\([^)]*(process\.env\.SUPABASE_DB_URL|connectionString)/, '不印連線字串（只提示變數名稱可以）')
  assert.doesNotMatch(src, /(process\.stdout\.write|console\.\w+)\(\s*(process\.env|client\b)/, '不直接印環境變數或連線物件')
  assert.match(src, /process\.exit\(code\)/)
  assert.match(src, /process\.exit\(2\)/)
})

test('查詢只讀：每個查詢都是 select、沒有寫入或 DDL、Vault 只讀名稱不讀內容', () => {
  const all = Object.entries(FACTS_SQL).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : Object.entries(v).map(([k2, v2]) => [`${k}.${k2}`, v2])))
  assert.ok(all.length >= 25, `找到 ${all.length} 個查詢`)
  for (const [k, sql] of all) {
    assert.match(sql, /^\s*select\b/i, `${k} 要是 select`)
    assert.doesNotMatch(sql, /\b(insert|update|delete|alter|drop|create|truncate|grant|revoke|vacuum)\b/i, `${k} 不可寫入或 DDL`)
  }
  assert.match(FACTS_SQL.vault, /from vault\.secrets where name = any/)
  const src = fs.readFileSync(new URL('../scripts/lib/rating-preseason-facts.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(src.replace(/^\s*\/\/.*$/gm, ''), /decrypted_secret/, '不讀 Vault 的內容（註解不算）')
})

// ───────── collectFacts：migration 還沒套用時也要印出完整報告（#508 第 1 點）─────────
// 假的資料庫，模擬 PostgreSQL 的兩個關鍵行為：
//   · 查詢不存在的資料表／函式會丟錯，而且錯誤之後交易被中止：後續任何查詢都丟 current transaction is aborted，直到 rollback to savepoint；
//   · to_regclass／to_regprocedure 找不到只回 null（不丟錯）。
function fakeDb({ present, failOn = null, ratings = [], history = [] }) {
  const state = { aborted: false, calls: [], errors: 0 }
  const ABORTED = 'current transaction is aborted, commands ignored until end of transaction block'
  const q = async (sql) => {
    state.calls.push(sql)
    if (/^rollback to savepoint /.test(sql)) { state.aborted = false; return [] }
    if (state.aborted) { state.errors += 1; throw new Error(ABORTED) }
    if (/^(savepoint|release savepoint) /.test(sql)) return []
    const fail = (msg) => { state.aborted = true; state.errors += 1; throw new Error(msg) }
    if (failOn && failOn.test(sql)) fail('permission denied for schema vault')
    // 存在檢查：不丟錯
    let m = sql.match(/to_regclass\('([\w.]+)'\)/)
    if (m) return [{ e: present.has(m[1]) }]
    m = sql.match(/to_regprocedure\('public\.(\w+)\(/)
    if (m) return [{ e: present.has(`public.${m[1]}`) }]
    // 查詢不存在的東西：丟錯並中止交易
    for (const rel of sql.matchAll(/\b(?:from|join) ((?:public|cron|vault)\.\w+)/g)) if (!present.has(rel[1])) fail(`relation "${rel[1]}" does not exist`)
    for (const fn of sql.matchAll(/has_function_privilege\('\w+', '(public\.\w+)\(/g)) if (!present.has(fn[1])) fail(`function ${fn[1]} does not exist`)
    if (/^select to_char\(\(now\(\)/.test(sql)) return [{ today: '2026-12-29' }]
    if (/from public\.schema_migrations/.test(sql)) return [...present].filter((x) => /^2027\d+_/.test(x)).map((version) => ({ version }))
    if (/from pg_class c/.test(sql)) return ['manager_ratings', 'manager_rating_history'].filter((t) => present.has(`public.${t}`)).map((relname) => ({ relname, relrowsecurity: true }))
    if (/information_schema\.columns/.test(sql) && /manager_rating_history/.test(sql)) return present.has('public.manager_rating_history') ? [{ column_name: 'lsi_multiplier', is_nullable: 'NO', column_default: '1' }, { column_name: 'anchor_pull', is_nullable: 'NO', column_default: '0' }] : []
    if (/information_schema\.columns/.test(sql)) return WEEKLY_STAT_COLUMNS.map((column_name) => ({ column_name }))
    if (/information_schema\.role_table_grants/.test(sql)) return [{ n: 0 }]
    if (/has_function_privilege\('service_role', 'public\.rating_apply_replay/.test(sql)) return [{ service_role: true, anon: false, authenticated: false }]
    if (/has_function_privilege/.test(sql)) return [{ service_role: false }]
    if (/from cron\.job/.test(sql)) return [{ jobname: 'rating-settle', schedule: EXPECTED_SCHEDULE, active: true }]
    if (/from pg_trigger/.test(sql)) return [{ n: present.has('public.trg_test_league_inherit_renewal') ? 1 : 0 }]
    if (/from public\.system_settings/.test(sql)) return []
    if (/from public\.test_league/.test(sql)) return [{ n: 4 }]
    if (/from public\.manager_rating_history where batch_date/.test(sql)) return [{ n: 0 }]
    if (/from public\.manager_ratings/.test(sql)) return [{ n: ratings.length, sum: ratings.reduce((a, b) => a + b, 0) }]
    if (/from public\.manager_rating_history/.test(sql)) return [{ n: history.length }]
    if (/from vault\.secrets/.test(sql)) return [{ name: 'cpbl_app_url' }, { name: 'cpbl_cron_secret' }]
    if (/from public\.cron_business_runs/.test(sql)) return [{ n: 3, failed: 0, last: '2026-12-29 01:10' }]
    throw new Error(`fakeDb 不認得的查詢：${sql.slice(0, 80)}`)
  }
  return { q, state }
}
const BASE = ['public.schema_migrations', 'public.system_settings', 'public.test_league', 'public.cron_business_runs', 'cron.job', 'vault.secrets']
const ALL = [...BASE, 'public.manager_ratings', 'public.manager_rating_history', 'public.rating_apply_replay', 'public.rating_settle_tick', 'public.trg_test_league_inherit_renewal', ...REQUIRED_MIGRATIONS]
const EVAL_OPTS = { seasonStart: '2027-01-01', epoch: '2027-01-01' }

test('collectFacts：積分 migration 一個都還沒套用，不丟例外、交易沒被中止、報告完整、結束碼 1', async () => {
  const db = fakeDb({ present: new Set(BASE) })
  const facts = await collectFacts(db.q)
  assert.equal(db.state.aborted, false)
  assert.equal(db.state.errors, 0, '沒有任何查詢丟錯（先確認存在再查）')
  assert.deepEqual(facts.queryErrors, [])
  assert.equal(facts.exists.manager_ratings, false)
  assert.equal(facts.exists.apply_replay, false)
  // 不存在的東西沒有被直接查詢
  const sqls = db.state.calls.join('\n')
  assert.doesNotMatch(sqls, /from public\.manager_ratings/)
  assert.doesNotMatch(sqls, /from public\.manager_rating_history/)
  assert.doesNotMatch(sqls, /has_function_privilege\('\w+', 'public\.rating_/)
  const checks = evaluateChecks(facts, EVAL_OPTS)
  const s = by(checks)
  assert.equal(exitCodeOf(checks), 1)
  for (const id of ['migrations', 'tables', 'columns', 'rls', 'func-apply', 'func-owner-only', 'trigger']) assert.equal(s[id], 'fail', `${id} 應該未通過`)
  assert.equal(s.queries, undefined, '沒有意外失敗的查詢')
  assert.match(checks.find((c) => c.id === 'func-apply').detail, /函式不存在/)
  assert.match(checks.find((c) => c.id === 'tables').detail, /缺少：manager_ratings、manager_rating_history/)
  const report = renderReport(checks, { today: facts.today })
  assert.match(report, /\*\*結論：有 \d+ 項未通過，請不要開啟開關。\*\*/)
  assert.match(report, /缺少：20270166_rating_tables/)
  assert.ok(report.includes(ENABLE_SQL), '報告仍然附上開關 SQL')
})

test('collectFacts：連 schema_migrations、pg_cron、Vault 都沒有也能完整報告', async () => {
  const db = fakeDb({ present: new Set() })
  const facts = await collectFacts(db.q)
  assert.equal(db.state.errors, 0)
  assert.deepEqual(facts.queryErrors, [])
  const checks = evaluateChecks(facts, EVAL_OPTS)
  assert.equal(exitCodeOf(checks), 1)
  assert.match(checks.find((c) => c.id === 'cron').detail, /cron\.job 不存在/)
  assert.match(checks.find((c) => c.id === 'vault').detail, /vault\.secrets 不存在/)
  assert.equal(by(checks).migrations, 'fail')
})

test('collectFacts：全部套用後沒有未通過項目', async () => {
  const db = fakeDb({ present: new Set(ALL) })
  const facts = await collectFacts(db.q)
  assert.equal(db.state.errors, 0)
  assert.deepEqual(facts.queryErrors, [])
  assert.equal(facts.exists.tick, true)
  assert.deepEqual([...facts.migrations].sort(), [...REQUIRED_MIGRATIONS].sort())
  assert.deepEqual(facts.funcPriv.applyReplay, { service_role: true, anon: false, authenticated: false })
  const checks = evaluateChecks(facts, EVAL_OPTS)
  assert.equal(exitCodeOf(checks), 0, checks.filter((c) => c.status === 'fail').map((c) => `${c.id}:${c.detail}`).join('；'))
})

test('collectFacts：某個查詢意外失敗時，用 savepoint 隔離，其他檢查照常，並列出失敗的查詢（不能當作通過）', async () => {
  const db = fakeDb({ present: new Set(ALL), failOn: /from vault\.secrets/ })
  const facts = await collectFacts(db.q)
  assert.equal(db.state.aborted, false, 'rollback to savepoint 之後交易恢復')
  assert.equal(facts.queryErrors.length, 1)
  assert.equal(facts.queryErrors[0].id, 'vault')
  assert.match(facts.queryErrors[0].message, /permission denied/)
  assert.deepEqual([...facts.migrations].sort(), [...REQUIRED_MIGRATIONS].sort(), '失敗前後的其他查詢都有結果')
  const checks = evaluateChecks(facts, EVAL_OPTS)
  const s = by(checks)
  assert.equal(s.queries, 'fail')
  assert.match(checks.find((c) => c.id === 'queries').detail, /vault：permission denied/)
  assert.equal(s.vault, 'fail')
  assert.equal(exitCodeOf(checks), 1)
  for (const c of checks) if (!['queries', 'vault'].includes(c.id)) assert.notEqual(c.status, 'fail', `${c.id} 不該連帶失敗`)
})

test('collectFacts：存在檢查本身失敗（Vault 存在但沒有 USAGE 權限）→ 「無法確認」，不能寫成「不存在」（#512 建議 2）', async () => {
  const db = fakeDb({ present: new Set(ALL), failOn: /to_regclass\('vault\.secrets'\)/ })
  const facts = await collectFacts(db.q)
  assert.equal(db.state.aborted, false, 'savepoint 還原，交易恢復')
  assert.equal(facts.exists.vault_secrets, null, '無法確認是 null，不是 false')
  assert.equal(facts.exists.cron_job, true, '其他物件的判斷不受影響')
  assert.deepEqual(facts.queryErrors.map((e) => e.id), ['exists.vault_secrets'])
  assert.deepEqual([...facts.migrations].sort(), [...REQUIRED_MIGRATIONS].sort(), '後續查詢正常')
  const checks = evaluateChecks(facts, EVAL_OPTS)
  const vault = checks.find((c) => c.id === 'vault')
  assert.equal(vault.status, 'fail')
  assert.match(vault.detail, /vault\.secrets 無法確認（權限不足或查詢失敗：.*permission denied/)
  assert.doesNotMatch(vault.detail, /不存在/, '不能說 Vault 不存在')
  assert.equal(by(checks).queries, 'fail', '原始錯誤仍列在「查詢都成功執行」')
  assert.equal(exitCodeOf(checks), 1)
  assert.equal(by(checks).migrations, 'pass')
})

test('evaluateChecks：exists 為 null（無法確認）與 false（不存在）的說明不同，兩者都未通過', () => {
  const facts = {
    today: '2026-12-29', migrations: [...REQUIRED_MIGRATIONS], tables: { manager_ratings: true, manager_rating_history: true },
    historyColumns: [{ column_name: 'lsi_multiplier', is_nullable: 'NO', column_default: '1' }, { column_name: 'anchor_pull', is_nullable: 'NO', column_default: '0' }],
    rls: { manager_ratings: true, manager_rating_history: true }, publicGrants: 0,
    funcPriv: { applyReplay: { service_role: null, anon: null, authenticated: null }, tick: { service_role: null }, triggerFn: { service_role: false } },
    cron: null, triggerExists: true, ratingEnabled: null, testLeagueCount: 0, historyBeforeEpoch: 0, ratingsCount: 0, historyCount: 0, ratingsSum: 0,
    vault: { cpbl_app_url: false, cpbl_cron_secret: false }, viewColumns: WEEKLY_STAT_COLUMNS, recentRuns: { n: 1, failed: 0, last: 'x' },
    exists: { apply_replay: null, tick: false, trigger_fn: true, cron_job: null, vault_secrets: false, system_settings: null, test_league: null },
    queryErrors: [
      { id: 'exists.apply_replay', message: 'permission denied for schema public' },
      { id: 'exists.cron_job', message: 'permission denied for schema cron' },
      { id: 'exists.system_settings', message: 'permission denied for table system_settings' },
    ],
  }
  const checks = evaluateChecks(facts, EVAL_OPTS)
  const d = (id) => checks.find((c) => c.id === id).detail
  assert.match(d('func-apply'), /無法確認（權限不足或查詢失敗：permission denied for schema public）/)
  assert.doesNotMatch(d('func-apply'), /函式不存在/)
  assert.match(d('func-owner-only'), /函式不存在：rating_settle_tick（20270168）/, 'false 仍說「不存在」')
  assert.doesNotMatch(d('cron'), /不存在|找不到/)
  assert.match(d('cron'), /cron\.job 無法確認（權限不足或查詢失敗：permission denied for schema cron）/)
  assert.match(d('vault'), /vault\.secrets 不存在/, 'false 仍說「不存在」')
  assert.match(d('flag'), /system_settings 無法確認（權限不足或查詢失敗：permission denied for table system_settings）/)
  assert.match(d('test-league'), /test_league 無法確認（權限不足或查詢失敗：原因不明）/, '沒有對應的錯誤紀錄時寫「原因不明」')
  const s = by(checks)
  for (const id of ['func-apply', 'func-owner-only', 'cron', 'vault']) assert.equal(s[id], 'fail', `${id} 應該未通過`)
  assert.equal(s.flag, 'warn')
  assert.equal(exitCodeOf(checks), 1)
})

test('collectFacts：每個查詢都先包 savepoint、成功就 release', async () => {
  const db = fakeDb({ present: new Set(ALL) })
  await collectFacts(db.q)
  const sp = db.state.calls.filter((s) => /^savepoint /.test(s)).length
  const rel = db.state.calls.filter((s) => /^release savepoint /.test(s)).length
  assert.ok(sp >= 20)
  assert.equal(sp, rel)
})
