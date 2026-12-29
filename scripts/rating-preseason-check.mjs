// 玩家積分（issue #484）啟用前檢查（#498 的清單）：只讀，不寫入任何資料。
//   node scripts/rating-preseason-check.mjs                 # 清單報告印到標準輸出
//   node scripts/rating-preseason-check.mjs --out report.md # 寫到檔案
// 環境變數（從 .env.local 讀）：SUPABASE_DB_URL（直連資料庫；唯讀交易，結束一律 rollback）。
// 不會印出連線字串、金鑰、email、帳號或聯盟名稱；Vault 只檢查「存在與否」（只讀 vault.secrets 的名稱欄，不讀 decrypted_secrets）。
// 結束碼：0 = 沒有未通過項目；1 = 有未通過項目（請不要開啟開關）；2 = 無法執行（沒有設定連線、沒有 pg）。
import fs from 'node:fs'
import { evaluateChecks, renderReport, exitCodeOf, REQUIRED_MIGRATIONS, RATING_TABLES, VAULT_SECRETS } from './lib/rating-preseason-core.mjs'
import { RATING_SEASON_START } from '../src/lib/shared/ratingInputs.js'
import { RATING_EPOCH_DATE } from '../src/lib/shared/ratingReplay.js'

for (const f of ['.env.local', '.env']) {
  if (!fs.existsSync(f)) continue
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
}
if (!process.env.SUPABASE_DB_URL) { console.error('請設定 SUPABASE_DB_URL'); process.exit(2) }
// pg 不是專案相依套件（只有這類腳本用到）：沒有就提示用 --no-save 暫時安裝
let pg
try { pg = (await import('pg')).default } catch { console.error('需要 pg：先執行 npm i pg --no-save'); process.exit(2) }

const outIdx = process.argv.indexOf('--out')
const outPath = outIdx > 0 ? process.argv[outIdx + 1] : null

const SQL = Object.freeze({
  today: "select to_char((now() at time zone 'Asia/Taipei')::date, 'YYYY-MM-DD') as today",
  migrations: 'select version from public.schema_migrations where version = any($1)',
  tables: "select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relname = any($1)",
  historyColumns: "select column_name, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = 'manager_rating_history' and column_name in ('lsi_multiplier', 'anchor_pull')",
  publicGrants: "select count(*)::int as n from information_schema.role_table_grants where table_schema = 'public' and table_name = any($1) and grantee in ('anon', 'authenticated', 'PUBLIC')",
  funcPriv: `select
    has_function_privilege('service_role', 'public.rating_apply_replay(bigint,bigint,date,jsonb,jsonb,jsonb)', 'execute') as apply_service,
    has_function_privilege('anon', 'public.rating_apply_replay(bigint,bigint,date,jsonb,jsonb,jsonb)', 'execute') as apply_anon,
    has_function_privilege('authenticated', 'public.rating_apply_replay(bigint,bigint,date,jsonb,jsonb,jsonb)', 'execute') as apply_authenticated,
    has_function_privilege('service_role', 'public.rating_settle_tick()', 'execute') as tick_service,
    has_function_privilege('service_role', 'public.trg_test_league_inherit_renewal()', 'execute') as trigger_service`,
  cron: "select jobname, schedule, active from cron.job where jobname = 'rating-settle'",
  trigger: "select count(*)::int as n from pg_trigger where tgname = 'test_league_inherit_renewal' and not tgisinternal",
  flag: "select value_bool from public.system_settings where key = 'rating_enabled'",
  testLeagues: 'select count(*)::int as n from public.test_league',
  historyBefore: 'select count(*)::int as n from public.manager_rating_history where batch_date < $1::date',
  counts: 'select (select count(*) from public.manager_ratings)::int as ratings, (select count(*) from public.manager_rating_history)::int as history, (select coalesce(sum(rating), 0) from public.manager_ratings) as sum',
  vault: 'select name from vault.secrets where name = any($1)',
  viewColumns: "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'v_weekly_manager_stats'",
  runs: "select count(*)::int as n, count(*) filter (where ok is not true)::int as failed, to_char(max(ran_at) at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI') as last from public.cron_business_runs where jobname = 'rating-settle' and ran_at > now() - interval '7 days'",
})

/** 唯讀蒐集事實（每個查詢都是 select；呼叫端負責 begin read only 與 rollback） */
async function collectFacts(q) {
  const one = async (sql, params) => (await q(sql, params))[0]
  const today = (await one(SQL.today)).today
  const migrations = (await q(SQL.migrations, [REQUIRED_MIGRATIONS])).map((r) => r.version)
  const tableRows = await q(SQL.tables, [RATING_TABLES])
  const tables = Object.fromEntries(RATING_TABLES.map((t) => [t, tableRows.some((r) => r.relname === t)]))
  const rls = Object.fromEntries(RATING_TABLES.map((t) => [t, tableRows.find((r) => r.relname === t)?.relrowsecurity ?? false]))
  const fp = await one(SQL.funcPriv)
  const flag = await q(SQL.flag)
  const counts = await one(SQL.counts)
  const runs = await one(SQL.runs)
  const vaultNames = (await q(SQL.vault, [VAULT_SECRETS])).map((r) => r.name)
  return {
    today,
    migrations,
    tables,
    historyColumns: await q(SQL.historyColumns),
    rls,
    publicGrants: (await one(SQL.publicGrants, [RATING_TABLES])).n,
    funcPriv: {
      applyReplay: { service_role: fp.apply_service, anon: fp.apply_anon, authenticated: fp.apply_authenticated },
      tick: { service_role: fp.tick_service },
      triggerFn: { service_role: fp.trigger_service },
    },
    cron: (await q(SQL.cron))[0] ?? null,
    triggerExists: (await one(SQL.trigger)).n > 0,
    ratingEnabled: flag.length ? Boolean(flag[0].value_bool) : null,
    testLeagueCount: (await one(SQL.testLeagues)).n,
    historyBeforeEpoch: tables.manager_rating_history ? (await one(SQL.historyBefore, [RATING_EPOCH_DATE])).n : 0,
    ratingsCount: counts.ratings,
    historyCount: counts.history,
    ratingsSum: Number(counts.sum),
    vault: Object.fromEntries(VAULT_SECRETS.map((n) => [n, vaultNames.includes(n)])),
    viewColumns: (await q(SQL.viewColumns)).map((r) => r.column_name),
    recentRuns: { n: runs.n, failed: runs.failed, last: runs.last },
  }
}

const client = new pg.Client({ connectionString: process.env.SUPABASE_DB_URL, ssl: { rejectUnauthorized: false } })
await client.connect()
let code = 0
try {
  await client.query('begin read only')
  await client.query("set local statement_timeout = '30s'")
  const facts = await collectFacts(async (sql, params) => (await client.query(sql, params)).rows)
  const checks = evaluateChecks(facts, { seasonStart: RATING_SEASON_START, epoch: RATING_EPOCH_DATE })
  const report = renderReport(checks, { today: facts.today })
  if (outPath) fs.writeFileSync(outPath, report, 'utf8')
  else process.stdout.write(report)
  code = exitCodeOf(checks)
} finally {
  await client.query('rollback').catch(() => {})
  await client.end()
}
process.exit(code)
