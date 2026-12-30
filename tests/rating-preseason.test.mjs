import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { evaluateChecks, renderReport, exitCodeOf, REQUIRED_MIGRATIONS, ENABLE_SQL, DISABLE_SQL, EXPECTED_SCHEDULE } from '../scripts/lib/rating-preseason-core.mjs'
import { collectFacts, SESSION_SETUP, SQL as FACTS_SQL } from '../scripts/lib/rating-preseason-facts.mjs'
import { safeErrorSummary } from '../scripts/lib/rating-safe-error.mjs'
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

test('腳本只讀：唯讀交易、結束 rollback、不印連線字串、exit code 契約（流程在 rating-preseason-run.mjs，環境變數與 pg 在 rating-preseason-entry.mjs）', () => {
  const entry = fs.readFileSync(new URL('../scripts/rating-preseason-check.mjs', import.meta.url), 'utf8')
  const entryLib = fs.readFileSync(new URL('../scripts/lib/rating-preseason-entry.mjs', import.meta.url), 'utf8')
  const runner = fs.readFileSync(new URL('../scripts/lib/rating-preseason-run.mjs', import.meta.url), 'utf8')
  const src = entry + '\n' + entryLib + '\n' + runner
  const code = src.replace(/^\s*\/\/.*$/gm, '') // 註解不算（註解裡也會提到 begin read only）
  // 唯讀交易的開始（begin read only）與逾時、row_security = off 都在 SESSION_SETUP（#521），腳本逐句執行
  assert.equal(SESSION_SETUP[0], 'begin read only')
  assert.match(code, /for \(const statement of SESSION_SETUP\) await client\.query\(statement\)/)
  assert.match(code, /client\.query\('rollback'\)/)
  assert.ok(code.indexOf('SESSION_SETUP) await client.query') < code.indexOf('collectFacts(async'), '先進入唯讀交易、再查詢')
  assert.doesNotMatch(code, /decrypted_secret/, '不讀 Vault 的內容（註解不算）')
  assert.doesNotMatch(src, /console\.\w+\([^)]*(process\.env\.SUPABASE_DB_URL|connectionString)/, '不印連線字串（只提示變數名稱可以）')
  assert.doesNotMatch(src, /(process\.stdout\.write|console\.\w+)\(\s*(process\.env|client\b)/, '不直接印環境變數或連線物件')
  assert.match(entry, /process\.exit\(code\)/)
  assert.match(entryLib, /return 2/, '讀不到 .env 檔、沒有連線設定、沒有 pg 都回 2（行為測試在 tests/rating-preseason-entry.test.mjs）')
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
// rls：受 RLS 限制的資料表（連線角色有 SELECT 權限、但沒有 BYPASSRLS）。沒有 set local row_security = off 時，查詢「成功」但被過濾成空集合（靜默）；
//   執行過 set local row_security = off 之後，同樣的查詢改成明確丟錯（query would be affected by row-level security policy），與 PostgreSQL 一致（#521）。
function fakeDb({ present, failOn = null, ratings = [], history = [], denyTables = [], denySchemas = [], rls = [] }) {
  const state = { aborted: false, calls: [], errors: 0, rowSecurityOff: false }
  const ABORTED = 'current transaction is aborted, commands ignored until end of transaction block'
  const q = async (sql) => {
    state.calls.push(sql)
    if (/^rollback to savepoint /.test(sql)) { state.aborted = false; return [] }
    if (state.aborted) { state.errors += 1; throw Object.assign(new Error(ABORTED), { code: '25P02' }) }
    if (/^(savepoint|release savepoint) /.test(sql)) return []
    if (/^set local row_security = off$/i.test(sql.trim())) { state.rowSecurityOff = true; return [] }
    if (/^(begin read only|set local statement_timeout)/i.test(sql.trim())) return []
    const fail = (msg, code = '42501') => { state.aborted = true; state.errors += 1; throw Object.assign(new Error(msg), { code }) }
    for (const rel of rls) {
      if (!new RegExp(`\\bfrom public\\.${rel}\\b`).test(sql)) continue
      if (state.rowSecurityOff) fail(`query would be affected by row-level security policy for table "${rel}"`)
      // 靜默過濾：成功，但是空集合
      if (rel === 'system_settings') return []
      if (rel === 'manager_ratings') return [{ n: 0, sum: 0 }]
      return [{ n: 0 }]
    }
    if (failOn && failOn.test(sql)) fail('permission denied for schema vault')
    // 權限不足（#517）：對 schema 沒有 USAGE（連 to_regclass 都失敗），或有 USAGE 但沒有資料表的 SELECT（讀資料才失敗）
    for (const schema of denySchemas) {
      if (new RegExp(`(to_regclass\\('${schema}\\.|to_regprocedure\\('${schema}\\.|\\b(?:from|join) ${schema}\\.|has_function_privilege\\('\\w+', '${schema}\\.)`).test(sql)) fail(`permission denied for schema ${schema}`)
    }
    for (const rel of denyTables) if (new RegExp(`\\b(?:from|join) ${rel.replace('.', '\\.')}\\b`).test(sql)) fail(`permission denied for table ${rel.split('.')[1]}`)
    // 存在檢查：不丟錯
    let m = sql.match(/to_regclass\('([\w.]+)'\)/)
    if (m) return [{ e: present.has(m[1]) }]
    m = sql.match(/to_regprocedure\('public\.(\w+)\(/)
    if (m) return [{ e: present.has(`public.${m[1]}`) }]
    // 查詢不存在的東西：丟錯並中止交易
    for (const rel of sql.matchAll(/\b(?:from|join) ((?:public|cron|vault)\.\w+)/g)) if (!present.has(rel[1])) fail(`relation "${rel[1]}" does not exist`, '42P01')
    for (const fn of sql.matchAll(/has_function_privilege\('\w+', '(public\.\w+)\(/g)) if (!present.has(fn[1])) fail(`function ${fn[1]} does not exist`, '42883')
    if (/^select to_char\(\(now\(\)/.test(sql)) return [{ today: '2026-12-29' }]
    if (/from public\.schema_migrations/.test(sql)) return [...present].filter((x) => /^2027\d+_/.test(x)).map((version) => ({ version }))
    if (/aclexplode/.test(sql)) return [{ n: 0 }]
    if (/from pg_attribute a/.test(sql) && /manager_rating_history/.test(sql)) return present.has('public.manager_rating_history') ? [{ column_name: 'lsi_multiplier', is_nullable: 'NO', column_default: '1' }, { column_name: 'anchor_pull', is_nullable: 'NO', column_default: '0' }] : []
    if (/from pg_attribute a/.test(sql)) return WEEKLY_STAT_COLUMNS.map((column_name) => ({ column_name }))
    if (/from pg_class c/.test(sql)) return ['manager_ratings', 'manager_rating_history'].filter((t) => present.has(`public.${t}`)).map((relname) => ({ relname, relrowsecurity: true }))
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
  assert.equal(facts.queryErrors[0].code, '42501')
  assert.equal(facts.queryErrors[0].summary, '權限不足')
  assert.equal('message' in facts.queryErrors[0], false, '不留原始錯誤訊息')
  assert.deepEqual([...facts.migrations].sort(), [...REQUIRED_MIGRATIONS].sort(), '失敗前後的其他查詢都有結果')
  const checks = evaluateChecks(facts, EVAL_OPTS)
  const s = by(checks)
  assert.equal(s.queries, 'fail')
  assert.match(checks.find((c) => c.id === 'queries').detail, /vault：權限不足（42501）/)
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
  assert.match(vault.detail, /vault\.secrets 無法確認（權限不足或查詢失敗：權限不足（42501））/)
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
      err('exists.apply_replay'),
      err('exists.cron_job'),
      err('exists.system_settings'),
    ],
  }
  const checks = evaluateChecks(facts, EVAL_OPTS)
  const d = (id) => checks.find((c) => c.id === id).detail
  assert.match(d('func-apply'), /無法確認（權限不足或查詢失敗：權限不足（42501））/)
  assert.doesNotMatch(d('func-apply'), /函式不存在/)
  assert.match(d('func-owner-only'), /函式不存在：rating_settle_tick（20270168）/, 'false 仍說「不存在」')
  assert.doesNotMatch(d('cron'), /不存在|找不到/)
  assert.match(d('cron'), /cron\.job 無法確認（權限不足或查詢失敗：權限不足（42501））/)
  assert.match(d('vault'), /vault\.secrets 不存在/, 'false 仍說「不存在」')
  assert.match(d('flag'), /system_settings 無法確認（權限不足或查詢失敗：權限不足（42501））/)
  assert.match(d('test-league'), /test_league 無法確認（權限不足或查詢失敗：原因不明）/, '沒有對應的錯誤紀錄時寫「原因不明」')
  const s = by(checks)
  for (const id of ['func-apply', 'func-owner-only', 'cron', 'vault']) assert.equal(s[id], 'fail', `${id} 應該未通過`)
  assert.equal(s.flag, 'warn')
  assert.equal(s['test-league'], 'fail', '#518：test_league 存在檢查失敗（null）要是未通過，不能是 warn')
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

// ───────── 讀取失敗不能誤報（#517）、test_league 無法確認要未通過（#518）─────────
// 三種情況必須分開：存在檢查失敗（exists === null）、資料查詢失敗（queryErrors 有該查詢的 id）、成功但結果是空集合。
// 前兩種「無法確認」：未通過（總開關 flag 是注意），文字統一寫「無法確認（權限不足或查詢失敗：…）」；第三種照原本的語意（0 列、沒有這一列＝預設關閉、缺少…）。
const UNCONFIRMED = /無法確認（權限不足或查詢失敗：/
const withErrors = (over, errors) => ({ ...good(), ...over, queryErrors: errors })
const err = (id, code = '42501') => ({ id, ...safeErrorSummary({ code }) })
const detailOf = (checks, id) => checks.find((c) => c.id === id).detail

// 每一項：哪個查詢失敗 → 受影響的檢查、預期狀態、「誤報」時才會出現的字樣
const UNREADABLE_CASES = [
  { check: 'migrations', query: 'migrations', facts: { migrations: [] }, status: 'fail', bad: /缺少|都已登記/ },
  { check: 'tables', query: 'tables', facts: { tables: { manager_ratings: false, manager_rating_history: false } }, status: 'fail', bad: /缺少|20270166/ },
  { check: 'rls', query: 'tables', facts: { rls: { manager_ratings: false, manager_rating_history: false } }, status: 'fail', bad: /=false|=true/ },
  { check: 'columns', query: 'historyColumns', facts: { historyColumns: [] }, status: 'fail', bad: /不存在|nullable/ },
  { check: 'grants', query: 'publicGrants', facts: { publicGrants: null }, status: 'fail', bad: /權限筆數/ },
  { check: 'func-apply', query: 'applyPriv', facts: { funcPriv: { applyReplay: { service_role: null, anon: null, authenticated: null }, tick: { service_role: false }, triggerFn: { service_role: false } } }, status: 'fail', bad: /service_role=null|函式不存在/ },
  { check: 'func-owner-only', query: 'tickPriv', facts: { funcPriv: { applyReplay: { service_role: true, anon: false, authenticated: false }, tick: { service_role: null }, triggerFn: { service_role: false } } }, status: 'fail', bad: /service_role=null/ },
  { check: 'func-owner-only', query: 'triggerFnPriv', facts: { funcPriv: { applyReplay: { service_role: true, anon: false, authenticated: false }, tick: { service_role: false }, triggerFn: { service_role: null } } }, status: 'fail', bad: /service_role=null/ },
  { check: 'cron', query: 'cron', facts: { cron: null }, status: 'fail', bad: /找不到排程|20270168/ },
  { check: 'trigger', query: 'trigger', facts: { triggerExists: false }, status: 'fail', bad: /找不到觸發器/ },
  { check: 'vault', query: 'vault', facts: { vault: { cpbl_app_url: false, cpbl_cron_secret: false } }, status: 'fail', bad: /缺少：|不存在/ },
  { check: 'view-columns', query: 'viewColumns', facts: { viewColumns: [] }, status: 'fail', bad: /缺少：/ },
  { check: 'test-league', query: 'testLeagues', facts: { testLeagueCount: 0 }, status: 'fail', bad: /0 個|資料表不存在/ },
  { check: 'history-epoch', query: 'historyBefore', facts: { historyBeforeEpoch: 0 }, status: 'fail', bad: /0 列/ },
  { check: 'ratings-empty', query: 'ratingsCount', facts: { ratingsCount: 0, historyCount: 0 }, status: 'fail', bad: /0 列/ },
  { check: 'ratings-empty', query: 'historyCount', facts: { ratingsCount: 0, historyCount: 0 }, status: 'fail', bad: /0 列/ },
  { check: 'flag', query: 'flag', facts: { ratingEnabled: null }, status: 'warn', bad: /預設關閉|沒有這一列|value_bool = false/ },
  { check: 'runs', query: 'runs', facts: { recentRuns: { n: 0, failed: 0, last: null } }, status: 'fail', bad: /沒有紀錄|網站尚未部署/ },
]

for (const c of UNREADABLE_CASES) {
  test(`#517：${c.query} 查詢失敗 → ${c.check} 標示「無法確認」（${c.status}），不顯示通過、0 列、缺少或預設關閉`, () => {
    const checks = evaluateChecks(withErrors(c.facts, [err(c.query)]), EVAL_OPTS)
    const item = checks.find((x) => x.id === c.check)
    assert.equal(item.status, c.status, `${c.check} 的狀態`)
    assert.match(item.detail, UNCONFIRMED)
    assert.match(item.detail, /權限不足（42501）/, '附安全的錯誤摘要（內建說明與代碼）')
    assert.doesNotMatch(item.detail, c.bad, '不能把預設值當成查詢結果')
    assert.equal(by(checks).queries, 'fail', '原始錯誤仍列在「查詢都成功執行」')
    assert.equal(exitCodeOf(checks), 1)
  })
}

test('#517：存在檢查失敗（exists 為 null）而被跳過的檢查，同樣標示「無法確認」', () => {
  const objects = {
    schema_migrations: 'migrations', cron_job: 'cron', vault_secrets: 'vault', system_settings: 'flag', cron_business_runs: 'runs',
    manager_ratings: 'ratings-empty', manager_rating_history: 'ratings-empty', test_league: 'test-league',
  }
  for (const [object, check] of Object.entries(objects)) {
    const checks = evaluateChecks({ ...good(), exists: { [object]: null }, queryErrors: [err(`exists.${object}`)] }, EVAL_OPTS)
    const item = checks.find((x) => x.id === check)
    assert.equal(item.status, check === 'flag' ? 'warn' : 'fail', `${object} → ${check}`)
    assert.match(item.detail, UNCONFIRMED, `${object} → ${check}`)
    assert.match(item.detail, /權限不足（42501）/)
  }
})

test('#517：查詢成功但結果是空集合時，維持原本的語意（沒有這一列＝預設關閉、0 列、沒有排程紀錄…）', () => {
  const checks = evaluateChecks({ ...good(), ratingEnabled: null, ratingsCount: 0, historyCount: 0, recentRuns: { n: 0, failed: 0, last: null }, queryErrors: [] }, EVAL_OPTS)
  assert.equal(detailOf(checks, 'flag'), '沒有這一列（預設關閉）')
  assert.equal(by(checks).flag, 'pass')
  assert.equal(by(checks)['ratings-empty'], 'pass')
  assert.match(detailOf(checks, 'ratings-empty'), /manager_ratings 0 列、manager_rating_history 0 列/)
  assert.equal(by(checks).runs, 'warn')
  assert.match(detailOf(checks, 'runs'), /沒有紀錄/)
  assert.equal(exitCodeOf(checks), 0)
})

test('#517／#518：所有「無法確認」的文字與狀態規則一致（同一個句型；fail，總開關為 warn）', () => {
  const ids = UNREADABLE_CASES.map((c) => c.query)
  const checks = evaluateChecks(withErrors({}, ids.map((id) => err(id))), EVAL_OPTS)
  const unconfirmed = checks.filter((c) => UNCONFIRMED.test(c.detail))
  assert.ok(unconfirmed.length >= 15, `無法確認的項目數：${unconfirmed.length}`)
  for (const c of unconfirmed) assert.equal(c.status, c.id === 'flag' ? 'warn' : 'fail', c.id)
})

test('#518：test_league 的四種狀態——無法確認＝未通過、明確不存在＝注意、成功查得空名單＝注意、非空名單＝資訊', () => {
  const run = (over, errors = []) => { const checks = evaluateChecks({ ...good(), ...over, queryErrors: errors }, EVAL_OPTS); return checks.find((x) => x.id === 'test-league') }
  const unknownItem = run({ exists: { test_league: null }, testLeagueCount: 0 }, [err('exists.test_league')])
  assert.equal(unknownItem.status, 'fail')
  assert.match(unknownItem.detail, /test_league 無法確認（權限不足或查詢失敗：權限不足（42501））/)
  assert.doesNotMatch(unknownItem.detail, /不存在/, '不能寫成資料表不存在')
  const noReason = run({ exists: { test_league: null }, testLeagueCount: 0 })
  assert.equal(noReason.status, 'fail')
  assert.match(noReason.detail, /原因不明/)
  const absent = run({ exists: { test_league: false }, testLeagueCount: 0 })
  assert.equal(absent.status, 'warn')
  assert.match(absent.detail, /test_league 資料表不存在/)
  const empty = run({ exists: { test_league: true }, testLeagueCount: 0 })
  assert.equal(empty.status, 'warn')
  assert.match(empty.detail, /0 個/)
  const some = run({ exists: { test_league: true }, testLeagueCount: 4 })
  assert.equal(some.status, 'info')
  assert.match(some.detail, /4 個/)
  // 名單讀取失敗（有 USAGE 但沒有 SELECT）同樣是無法確認
  const unreadable = run({ exists: { test_league: true }, testLeagueCount: 0 }, [err('testLeagues')])
  assert.equal(unreadable.status, 'fail')
  assert.match(unreadable.detail, UNCONFIRMED)
})

test('#517 重現 1（假資料庫）：有 schema USAGE、沒有資料表 SELECT → 讀取資料的項目都是「無法確認」，不是通過、0 列、缺少或預設關閉', async () => {
  const deny = ['public.schema_migrations', 'public.system_settings', 'public.test_league', 'public.cron_business_runs', 'public.manager_ratings', 'public.manager_rating_history', 'cron.job', 'vault.secrets']
  const db = fakeDb({ present: new Set(ALL), ratings: [500, 500], history: [1, 2], denyTables: deny })
  const facts = await collectFacts(db.q)
  assert.equal(db.state.aborted, false, 'savepoint 還原，交易恢復')
  assert.equal(facts.exists.manager_ratings, true, '存在檢查成功（有 USAGE）')
  const failedIds = facts.queryErrors.map((e) => e.id)
  for (const id of ['migrations', 'flag', 'testLeagues', 'historyBefore', 'ratingsCount', 'historyCount', 'vault', 'cron', 'runs']) assert.ok(failedIds.includes(id), `${id} 讀取失敗`)
  const checks = evaluateChecks(facts, EVAL_OPTS)
  const s = by(checks)
  for (const id of ['migrations', 'cron', 'vault', 'test-league', 'history-epoch', 'ratings-empty', 'runs']) {
    assert.equal(s[id], 'fail', `${id} 要未通過`)
    assert.match(detailOf(checks, id), UNCONFIRMED, id)
    assert.match(detailOf(checks, id), /權限不足（42501）/, id)
  }
  assert.equal(s.flag, 'warn')
  assert.match(detailOf(checks, 'flag'), /無法確認開關目前的值/)
  assert.doesNotMatch(detailOf(checks, 'flag'), /預設關閉|沒有這一列/)
  assert.doesNotMatch(detailOf(checks, 'ratings-empty'), /0 列/)
  assert.doesNotMatch(detailOf(checks, 'vault'), /缺少|不存在/)
  assert.equal(exitCodeOf(checks), 1)
})

test('#517 重現 2（假資料庫）：兩張積分表各有 2 列，但沒有 public schema 的 USAGE → 積分表與歷史表的檢查都是「無法確認」，不是 0 列通過', async () => {
  const db = fakeDb({ present: new Set(ALL), ratings: [500, 520], history: [1, 2], denySchemas: ['public'] })
  const facts = await collectFacts(db.q)
  assert.equal(db.state.aborted, false)
  assert.equal(facts.exists.manager_ratings, null, '存在檢查本身失敗是 null，不是 false')
  assert.equal(facts.exists.manager_rating_history, null)
  const checks = evaluateChecks(facts, EVAL_OPTS)
  const empty = checks.find((x) => x.id === 'ratings-empty')
  assert.equal(empty.status, 'fail')
  assert.match(empty.detail, UNCONFIRMED)
  assert.doesNotMatch(empty.detail, /0 列/)
  assert.equal(by(checks)['history-epoch'] === 'pass', false, 'history-epoch 不能誤報 0 列通過')
  assert.equal(exitCodeOf(checks), 1)
})

test('欄位與權限查詢用系統目錄（pg_attribute、aclexplode），不用 information_schema（權限不足的角色會得到空集合而不是錯誤）', () => {
  for (const key of ['historyColumns', 'publicGrants', 'viewColumns']) assert.doesNotMatch(FACTS_SQL[key], /information_schema/, key)
  assert.match(FACTS_SQL.historyColumns, /pg_attribute/)
  assert.match(FACTS_SQL.viewColumns, /pg_attribute/)
  assert.match(FACTS_SQL.publicGrants, /aclexplode/)
})

// ───────── RLS 靜默過濾（#521 必修 2）：連線角色有 SELECT 權限、但表受 RLS 限制 ─────────
test('SESSION_SETUP：begin read only 開頭、30 秒逾時、set local row_security = off；腳本逐句執行它（不再自己寫死）', () => {
  assert.equal(SESSION_SETUP[0], 'begin read only')
  assert.ok(SESSION_SETUP.includes("set local statement_timeout = '30s'"))
  assert.ok(SESSION_SETUP.includes('set local row_security = off'))
  assert.ok(SESSION_SETUP.indexOf('set local row_security = off') > 0, 'set local 要在 begin 之後（交易內才有效）')
  const script = fs.readFileSync(new URL('../scripts/lib/rating-preseason-run.mjs', import.meta.url), 'utf8')
  assert.match(script, /for \(const statement of SESSION_SETUP\) await client\.query\(statement\)/)
  assert.doesNotMatch(script.replace(/^\s*\/\/.*$/gm, ''), /client\.query\('begin read only'\)/, '不能在腳本裡另外寫死，漏掉 row_security')
})

test('RLS 靜默過濾：沒有 row_security = off 時，受 RLS 限制的角色查到空集合、三項誤報通過（問題重現）', async () => {
  const db = fakeDb({ present: new Set(ALL), ratings: [510, 490], history: [1], rls: ['manager_ratings', 'manager_rating_history', 'system_settings'] })
  const facts = await collectFacts(db.q) // 沒有執行 SESSION_SETUP
  assert.deepEqual(facts.queryErrors, [], '查詢「成功」，savepoint 辨識不出來')
  const s = by(evaluateChecks(facts, EVAL_OPTS))
  assert.equal(s['ratings-empty'], 'pass', '實際有 2 筆積分、1 筆歷史，卻顯示 0 列通過')
  assert.equal(s['history-epoch'], 'pass')
  assert.equal(s.flag, 'pass')
})

test('RLS 靜默過濾：執行 SESSION_SETUP（含 row_security = off）後，受限的查詢明確失敗 → ratings-empty、history-epoch 未通過，flag 注意（無法確認），結束碼 1', async () => {
  const db = fakeDb({ present: new Set(ALL), ratings: [510, 490], history: [1], rls: ['manager_ratings', 'manager_rating_history', 'system_settings'] })
  for (const statement of SESSION_SETUP) await db.q(statement)
  const facts = await collectFacts(db.q)
  assert.equal(db.state.aborted, false, 'savepoint 還原，交易恢復')
  assert.deepEqual(facts.queryErrors.map((e) => e.id).sort(), ['flag', 'historyBefore', 'historyCount', 'ratingsCount'])
  assert.ok(facts.queryErrors.every((e) => e.code === '42501' && e.summary === '受列級安全（RLS）限制，無法讀取'), 'RLS 擋住：代碼 42501 與內建說明（不留原始訊息）')
  const checks = evaluateChecks(facts, EVAL_OPTS)
  const s = by(checks)
  const d = (id) => checks.find((c) => c.id === id).detail
  assert.equal(s['ratings-empty'], 'fail')
  assert.match(d('ratings-empty'), /無法確認（權限不足或查詢失敗：受列級安全（RLS）限制，無法讀取（42501）/)
  assert.equal(s['history-epoch'], 'fail')
  assert.match(d('history-epoch'), /無法確認/)
  assert.equal(s.flag, 'warn')
  assert.match(d('flag'), /無法確認/)
  assert.equal(s.queries, 'fail')
  assert.equal(exitCodeOf(checks), 1)
  assert.doesNotMatch(d('queries'), /\bselect\b/i, '錯誤摘要不含完整 SQL')
})

test('有 BYPASSRLS 的角色（Supabase 的 postgres）不受 row_security = off 影響：照常查得到資料、沒有 queryErrors', async () => {
  const db = fakeDb({ present: new Set(ALL), ratings: [510, 490], history: [1] }) // 沒有 RLS 限制
  for (const statement of SESSION_SETUP) await db.q(statement)
  const facts = await collectFacts(db.q)
  assert.deepEqual(facts.queryErrors, [])
  assert.equal(facts.ratingsCount, 2)
  assert.equal(facts.historyCount, 1)
})

// ───────── 總開關無法確認時的標題（#521 建議 2）─────────
test('總開關 rating_enabled：無法確認時標題是中性的「狀態」，不能寫「維持關閉」；確認是關閉時才寫「維持關閉」', () => {
  const base = { ...good(), ratingEnabled: null }
  const unreadableFlag = evaluateChecks({ ...base, queryErrors: [err('flag')] }, EVAL_OPTS).find((c) => c.id === 'flag')
  assert.equal(unreadableFlag.status, 'warn')
  assert.equal(unreadableFlag.title, '總開關 rating_enabled 狀態')
  assert.match(unreadableFlag.detail, /無法確認/)
  const noTable = evaluateChecks({ ...base, exists: { ...(good().exists || {}), system_settings: false } }, EVAL_OPTS).find((c) => c.id === 'flag')
  assert.equal(noTable.title, '總開關 rating_enabled 狀態')
  assert.doesNotMatch(noTable.title, /維持關閉/)
  const confirmedOff = evaluateChecks({ ...good(), ratingEnabled: false }, EVAL_OPTS).find((c) => c.id === 'flag')
  assert.equal(confirmedOff.status, 'pass')
  assert.match(confirmedOff.title, /維持關閉/)
})
