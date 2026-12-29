import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { evaluateChecks, renderReport, exitCodeOf, REQUIRED_MIGRATIONS, ENABLE_SQL, DISABLE_SQL, EXPECTED_SCHEDULE } from '../scripts/lib/rating-preseason-core.mjs'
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
const idOf = { 'columns-default': 'columns', 'columns-null': 'columns', 'func-apply-service': 'func-apply', 'cron-inactive': 'cron', 'cron-schedule': 'cron' }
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

test('腳本只讀：唯讀交易、結束 rollback、只有 select、不印連線字串、Vault 只讀名稱不讀內容、exit code 契約', () => {
  const src = fs.readFileSync(new URL('../scripts/rating-preseason-check.mjs', import.meta.url), 'utf8')
  const code = src.replace(/^\s*\/\/.*$/gm, '') // 註解不算（註解裡也會提到 begin read only）
  assert.match(code, /client\.query\('begin read only'\)/)
  assert.match(code, /client\.query\('rollback'\)/)
  assert.ok(code.indexOf("client.query('begin read only')") < code.indexOf('collectFacts(async'), '先進入唯讀交易、再查詢')
  const sqls = [...src.matchAll(/^\s+(\w+): (?:"|'|`)([\s\S]*?)(?:"|'|`),?$/gm)].map((m) => m[2]).filter((s) => /^\s*select/i.test(s))
  assert.ok(sqls.length >= 15, `找到 ${sqls.length} 個查詢`)
  const body = src.slice(src.indexOf('const SQL = Object.freeze'), src.indexOf('/** 唯讀蒐集事實'))
  assert.doesNotMatch(body, /\b(insert|update|delete|alter|drop|create|truncate|grant|revoke|vacuum)\b/i, '查詢裡沒有寫入或 DDL')
  assert.match(body, /from vault\.secrets where name = any/)
  assert.doesNotMatch(src.replace(/^\s*\/\/.*$/gm, ''), /decrypted_secret/, '不讀 Vault 的內容（註解不算）')
  assert.doesNotMatch(src, /console\.\w+\([^)]*(process\.env\.SUPABASE_DB_URL|connectionString)/, '不印連線字串（只提示變數名稱可以）')
  assert.doesNotMatch(src, /(process\.stdout\.write|console\.\w+)\(\s*(process\.env|client\b)/, '不直接印環境變數或連線物件')
  assert.match(src, /process\.exit\(code\)/)
  assert.match(src, /process\.exit\(2\)/)
})
