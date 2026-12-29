// 玩家積分（issue #484）啟用前檢查：「唯讀蒐集事實」。scripts/rating-preseason-check.mjs 負責連線與交易，這裡只管查詢。
// 不連 pg 也能 import（測試用假的 q 驗證）。每個查詢都是 select；呼叫端負責 begin read only 與 rollback。
//
// 為什麼要有存在檢查（#508 第 1 點）：這份檢查最需要的情境，就是 migration「還沒套用」的時候。
// 資料表或函式不存在時，直接查它會丟錯誤，唯讀交易被中止，後面所有查詢都回 current transaction is aborted，腳本以未處理例外結束、沒有報告。
// 所以：
//   1. 先用 to_regclass／to_regprocedure 一次問清楚「哪些東西存在」（這些函式找不到只回 null，不丟錯、不中止交易）；
//   2. 只查存在的東西；不存在的當成「該項未通過」（evaluateChecks 會說明是哪個東西不存在）；
//   3. 其餘每個查詢再各包一層 savepoint：萬一還是失敗（權限、版本差異），只還原那個 savepoint、記進 queryErrors，其他檢查照常跑。
import { REQUIRED_MIGRATIONS, RATING_TABLES, VAULT_SECRETS } from './rating-preseason-core.mjs'
import { RATING_EPOCH_DATE } from '../../src/lib/shared/ratingReplay.js'
import { safeErrorSummary } from './rating-safe-error.mjs'

const APPLY_SIG = 'public.rating_apply_replay(bigint,bigint,date,jsonb,jsonb,jsonb)'
const TICK_SIG = 'public.rating_settle_tick()'
const TRIGGER_FN_SIG = 'public.trg_test_league_inherit_renewal()'

/**
 * 連線後、蒐集事實之前要依序執行的交易設定（呼叫端 scripts/rating-preseason-check.mjs 逐句執行）：
 *   1. begin read only：唯讀交易，結束一律 rollback。
 *   2. statement_timeout：單一查詢最多 30 秒。
 *   3. set local row_security = off（#521）：這份檢查要看的是「有沒有資料」。若連線角色有 SELECT 權限、但表受 RLS 限制，查詢會「成功」回傳被過濾後的空集合，
 *      savepoint 辨識不出來，ratings-empty、history-epoch 會誤報通過、總開關誤報「沒有這一列（預設關閉）」。
 *      row_security = off 讓「會被 RLS 過濾的查詢」改成明確丟錯（query would be affected by row-level security policy），
 *      由 savepoint 記進 queryErrors，對應項目標示「無法確認」。這不授予任何繞過 RLS 的權限；
 *      對有 BYPASSRLS 的角色（Supabase 的 postgres、service_role）不受影響，查詢照常成功。
 */
export const SESSION_SETUP = Object.freeze([
  'begin read only',
  "set local statement_timeout = '30s'",
  'set local row_security = off',
])

export const SQL = Object.freeze({
  today: "select to_char((now() at time zone 'Asia/Taipei')::date, 'YYYY-MM-DD') as today",
  // 「存在嗎」：to_regclass／to_regprocedure 找不到回 null（不丟錯）；整個 schema 不存在（例如沒有 cron、vault）也是 null。
  // 一個物件一個查詢（各自包 savepoint），某一個意外失敗（例如對 vault schema 沒有 USAGE 權限）不會連累其他物件的判斷。
  exists: Object.freeze({
    schema_migrations: "select to_regclass('public.schema_migrations') is not null as e",
    manager_ratings: "select to_regclass('public.manager_ratings') is not null as e",
    manager_rating_history: "select to_regclass('public.manager_rating_history') is not null as e",
    system_settings: "select to_regclass('public.system_settings') is not null as e",
    test_league: "select to_regclass('public.test_league') is not null as e",
    cron_business_runs: "select to_regclass('public.cron_business_runs') is not null as e",
    cron_job: "select to_regclass('cron.job') is not null as e",
    vault_secrets: "select to_regclass('vault.secrets') is not null as e",
    apply_replay: `select to_regprocedure('${APPLY_SIG}') is not null as e`,
    tick: `select to_regprocedure('${TICK_SIG}') is not null as e`,
    trigger_fn: `select to_regprocedure('${TRIGGER_FN_SIG}') is not null as e`,
  }),
  migrations: 'select version from public.schema_migrations where version = any($1)',
  tables: "select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relname = any($1)",
  // 欄位與權限都用系統目錄（pg_attribute、pg_class.relacl）查，不用 information_schema：information_schema.columns／role_table_grants 只列出「目前角色有權限看」的列，
  // 權限不足的角色會得到「空集合」而不是錯誤，會被誤判成「欄位不存在」「沒有任何權限（通過）」（#517）。系統目錄任何角色都讀得到，結果與角色權限無關。
  historyColumns: `select a.attname as column_name, case when a.attnotnull then 'NO' else 'YES' end as is_nullable, pg_get_expr(d.adbin, d.adrelid) as column_default
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where n.nspname = 'public' and c.relname = 'manager_rating_history' and a.attnum > 0 and not a.attisdropped and a.attname in ('lsi_multiplier', 'anchor_pull')`,
  publicGrants: `select count(*)::int as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
    cross join lateral aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) a
    where n.nspname = 'public' and c.relname = any($1) and (a.grantee = 0 or a.grantee in (select oid from pg_roles where rolname in ('anon', 'authenticated')))`,
  applyPriv: `select
    has_function_privilege('service_role', '${APPLY_SIG}', 'execute') as service_role,
    has_function_privilege('anon', '${APPLY_SIG}', 'execute') as anon,
    has_function_privilege('authenticated', '${APPLY_SIG}', 'execute') as authenticated`,
  tickPriv: `select has_function_privilege('service_role', '${TICK_SIG}', 'execute') as service_role`,
  triggerFnPriv: `select has_function_privilege('service_role', '${TRIGGER_FN_SIG}', 'execute') as service_role`,
  cron: "select jobname, schedule, active from cron.job where jobname = 'rating-settle'",
  trigger: "select count(*)::int as n from pg_trigger where tgname = 'test_league_inherit_renewal' and not tgisinternal",
  flag: "select value_bool from public.system_settings where key = 'rating_enabled'",
  testLeagues: 'select count(*)::int as n from public.test_league',
  historyBefore: 'select count(*)::int as n from public.manager_rating_history where batch_date < $1::date',
  ratingsCount: 'select count(*)::int as n, coalesce(sum(rating), 0) as sum from public.manager_ratings',
  historyCount: 'select count(*)::int as n from public.manager_rating_history',
  vault: 'select name from vault.secrets where name = any($1)',
  viewColumns: "select a.attname as column_name from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = 'v_weekly_manager_stats' and a.attnum > 0 and not a.attisdropped",
  runs: "select count(*)::int as n, count(*) filter (where ok is not true)::int as failed, to_char(max(ran_at) at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI') as last from public.cron_business_runs where jobname = 'rating-settle' and ran_at > now() - interval '7 days'",
})

/**
 * 唯讀蒐集事實。q(sql, params) → rows（呼叫端包 pg client；必須已在唯讀交易內）。
 * 回傳的 facts 欄位見 rating-preseason-core.mjs 的 evaluateChecks；另有：
 *   exists        { 名稱: true | false | null }  各個物件存不存在：true 存在、false 確定不存在、null 無法確認（存在檢查本身失敗；物件不存在或無法確認時，對應欄位是空值／預設值）
 *   queryErrors   [{ id, code, summary }]   有查詢意外失敗（已用 savepoint 還原，其他檢查不受影響）。code＝固定格式的錯誤代碼（SQLSTATE 或 Node 代碼，沒有就是 null）、
 *                 summary＝內建的安全說明；**沒有原始錯誤訊息**（可能含連線字串、密碼、SQL），見 rating-safe-error.mjs（#521）
 */
export async function collectFacts(q, { epoch = RATING_EPOCH_DATE } = {}) {
  const queryErrors = []
  let sp = 0
  /** 每個查詢各包一層 savepoint；失敗只還原自己，回傳 null */
  const safe = async (id, sql, params) => {
    const name = `rating_check_${++sp}`
    await q(`savepoint ${name}`)
    try {
      const rows = await q(sql, params)
      await q(`release savepoint ${name}`)
      return rows
    } catch (e) {
      await q(`rollback to savepoint ${name}`).catch(() => {})
      // 只留「查詢 id、安全代碼、內建說明」：不留原始錯誤訊息（可能含連線字串、密碼、SQL；見 rating-safe-error.mjs）
      queryErrors.push({ id, ...safeErrorSummary(e) })
      return null
    }
  }
  const one = async (id, sql, params) => (await safe(id, sql, params))?.[0] ?? null

  const today = (await one('today', SQL.today))?.today ?? null
  // 三種結果：true＝存在、false＝確定不存在、null＝無法確認（存在檢查本身失敗，例如對 vault schema 沒有 USAGE 權限；原因在 queryErrors，id 是 exists.<名稱>）。
  // 「無法確認」不能當成「不存在」：報告要分開說，維護者才不會去重裝一個其實已經存在的東西（#512）。
  const has = {}
  for (const [k, sql] of Object.entries(SQL.exists)) {
    const row = await one(`exists.${k}`, sql)
    has[k] = row === null ? null : row.e === true
  }

  const migrations = has.schema_migrations ? ((await safe('migrations', SQL.migrations, [REQUIRED_MIGRATIONS])) || []).map((r) => r.version) : []
  const tableRows = (await safe('tables', SQL.tables, [RATING_TABLES])) || []
  const tables = Object.fromEntries(RATING_TABLES.map((t) => [t, tableRows.some((r) => r.relname === t)]))
  const rls = Object.fromEntries(RATING_TABLES.map((t) => [t, tableRows.find((r) => r.relname === t)?.relrowsecurity ?? false]))
  const publicGrants = (await one('publicGrants', SQL.publicGrants, [RATING_TABLES]))?.n ?? null

  const applyPriv = has.apply_replay ? await one('applyPriv', SQL.applyPriv) : null
  const tickPriv = has.tick ? await one('tickPriv', SQL.tickPriv) : null
  const triggerFnPriv = has.trigger_fn ? await one('triggerFnPriv', SQL.triggerFnPriv) : null

  const flagRows = has.system_settings ? await safe('flag', SQL.flag) : null
  const ratingsRow = has.manager_ratings ? await one('ratingsCount', SQL.ratingsCount) : null
  const historyRow = has.manager_rating_history ? await one('historyCount', SQL.historyCount) : null
  const runs = has.cron_business_runs ? await one('runs', SQL.runs) : null
  const vaultNames = has.vault_secrets ? ((await safe('vault', SQL.vault, [VAULT_SECRETS])) || []).map((r) => r.name) : []

  return {
    today,
    exists: has,
    migrations,
    tables,
    historyColumns: (await safe('historyColumns', SQL.historyColumns)) || [],
    rls,
    publicGrants,
    funcPriv: {
      applyReplay: { service_role: applyPriv?.service_role ?? null, anon: applyPriv?.anon ?? null, authenticated: applyPriv?.authenticated ?? null },
      tick: { service_role: tickPriv?.service_role ?? null },
      triggerFn: { service_role: triggerFnPriv?.service_role ?? null },
    },
    cron: has.cron_job ? ((await safe('cron', SQL.cron)) || [])[0] ?? null : null,
    triggerExists: ((await one('trigger', SQL.trigger))?.n ?? 0) > 0,
    ratingEnabled: flagRows && flagRows.length ? Boolean(flagRows[0].value_bool) : null,
    testLeagueCount: has.test_league ? ((await one('testLeagues', SQL.testLeagues))?.n ?? 0) : 0,
    historyBeforeEpoch: tables.manager_rating_history ? ((await one('historyBefore', SQL.historyBefore, [epoch]))?.n ?? 0) : 0,
    ratingsCount: ratingsRow?.n ?? 0,
    historyCount: historyRow?.n ?? 0,
    ratingsSum: Number(ratingsRow?.sum ?? 0),
    vault: Object.fromEntries(VAULT_SECRETS.map((n) => [n, vaultNames.includes(n)])),
    viewColumns: ((await safe('viewColumns', SQL.viewColumns)) || []).map((r) => r.column_name),
    recentRuns: { n: runs?.n ?? 0, failed: runs?.failed ?? 0, last: runs?.last ?? null },
    queryErrors,
  }
}
