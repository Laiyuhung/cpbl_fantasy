// 玩家積分（issue #484）啟用前檢查（#498 的清單）的判定邏輯：純函式，不連資料庫、不讀時間（today 由呼叫端傳入）。
// scripts/rating-preseason-check.mjs 負責「唯讀地蒐集事實」，這裡負責「事實 → 通過／未通過」。
import { WEEKLY_STAT_COLUMNS, RATING_SEASON_START } from '../../src/lib/shared/ratingInputs.js'
import { RATING_EPOCH_DATE } from '../../src/lib/shared/ratingReplay.js'

// 啟用前必須已套用並登記的 migration（之後新增積分 migration 時，在這裡加一行並更新 #498 的清單）
export const REQUIRED_MIGRATIONS = Object.freeze([
  '20270166_rating_tables',
  '20270167_test_league_inherit_renewal',
  '20270168_rating_settle_schedule',
  '20270169_rating_apply_replay',
  '20270170_rating_history_skill_columns',
  '20270175_rating_hide_from_leaderboard',
])
export const RATING_TABLES = Object.freeze(['manager_ratings', 'manager_rating_history'])
export const VAULT_SECRETS = Object.freeze(['cpbl_app_url', 'cpbl_cron_secret'])
export const EXPECTED_SCHEDULE = '10 17 * * *' // 每天台灣 01:10

// 開啟與停用總開關的 SQL（維護者在 Supabase SQL Editor 自己執行；本腳本不執行）
export const ENABLE_SQL = `insert into public.system_settings (key, value_bool) values ('rating_enabled', true)
on conflict (key) do update set value_bool = excluded.value_bool, updated_at = now();`
export const DISABLE_SQL = `update public.system_settings set value_bool = false, updated_at = now() where key = 'rating_enabled';`

const item = (id, title, status, detail = '') => ({ id, title, status, detail })
const ok = (cond) => (cond ? 'pass' : 'fail')
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)

/**
 * facts（唯讀查詢的結果，欄位見 scripts/rating-preseason-check.mjs 的 collectFacts）：
 *   today                     台灣日期 YYYY-MM-DD
 *   migrations                已登記的 schema_migrations.version（陣列）
 *   tables                    { manager_ratings: boolean, manager_rating_history: boolean }
 *   historyColumns            manager_rating_history 的欄位 [{ column_name, is_nullable, column_default }]
 *   rls                       { 表名: boolean }
 *   publicGrants              anon／authenticated／PUBLIC 對兩張表的權限筆數
 *   funcPriv                  { applyReplay: {service_role, anon, authenticated}, tick: {service_role}, triggerFn: {service_role} }（boolean）
 *   cron                      { jobname, schedule, active } 或 null
 *   triggerExists             boolean
 *   ratingEnabled             null（沒有這一列）、true、false
 *   testLeagueCount           number
 *   historyBeforeEpoch        manager_rating_history 中結算日早於起算日的列數
 *   ratingsCount、historyCount、ratingsSum
 *   vault                     { 名稱: boolean }（只看存不存在）
 *   viewColumns               v_weekly_manager_stats 的欄位名稱
 *   recentRuns                { n, failed, last }（近 7 天 rating-settle 的 cron_business_runs）
 *   exists                    { 物件名: true | false | null }（資料表、函式、cron、vault 存不存在；沒有這個欄位時視為都存在）。
 *                             false＝確定不存在；null＝無法確認（存在檢查本身失敗，例如權限不足），原因在 queryErrors（id 是 exists.<名稱>）。
 *                             兩者對應的檢查都會「未通過」，但說明不同：不存在 → 說明是哪個物件不存在；無法確認 → 寫「無法確認（權限不足或查詢失敗：…）」，不能寫成不存在（#512）
 *   queryErrors               [{ id, message }]（有查詢意外失敗；已用 savepoint 還原，其他檢查照常）
 * 回傳 [{ id, title, status: 'pass' | 'fail' | 'warn' | 'info', detail }]
 */
export function evaluateChecks(facts, { seasonStart = RATING_SEASON_START, epoch = RATING_EPOCH_DATE } = {}) {
  const out = []
  const f = facts
  const missing = (k) => f.exists?.[k] === false // 明確知道「不存在」才算；沒有 exists 欄位時不判斷
  const unknown = (k) => f.exists?.[k] === null // 存在檢查本身失敗（權限不足等）：無法確認，不是「不存在」
  const unknownWhy = (k) => {
    const e = (f.queryErrors || []).find((x) => x.id === `exists.${k}`)
    return `無法確認（權限不足或查詢失敗：${e ? e.message : '原因不明'}）`
  }

  const missingMig = REQUIRED_MIGRATIONS.filter((v) => !(f.migrations || []).includes(v))
  out.push(item('migrations', '所有積分 migration 已套用並登記', ok(missingMig.length === 0), missingMig.length ? `缺少：${missingMig.join('、')}` : `${REQUIRED_MIGRATIONS.length} 個都已登記`))

  const missingTables = RATING_TABLES.filter((t) => !f.tables?.[t])
  out.push(item('tables', '兩張積分資料表存在', ok(missingTables.length === 0), missingTables.length ? `缺少：${missingTables.join('、')}（20270166 尚未套用？）` : RATING_TABLES.join('、')))

  const col = (name) => (f.historyColumns || []).find((c) => c.column_name === name)
  const colOk = (name, def) => {
    const c = col(name)
    return Boolean(c) && c.is_nullable === 'NO' && Number(String(c.column_default ?? '').replace(/[^0-9.\-]/g, '')) === def
  }
  out.push(item('columns', '歷史表有 lsi_multiplier（預設 1）與 anchor_pull（預設 0），都不可為 null（20270170）', ok(colOk('lsi_multiplier', 1) && colOk('anchor_pull', 0)),
    `lsi_multiplier：${col('lsi_multiplier') ? `${col('lsi_multiplier').column_default}／nullable=${col('lsi_multiplier').is_nullable}` : '不存在'}；anchor_pull：${col('anchor_pull') ? `${col('anchor_pull').column_default}／nullable=${col('anchor_pull').is_nullable}` : '不存在'}`))

  out.push(item('rls', '兩張表的 RLS 已開啟', ok(RATING_TABLES.every((t) => f.rls?.[t] === true)), RATING_TABLES.map((t) => `${t}=${f.rls?.[t]}`).join('、')))
  out.push(item('grants', 'anon／authenticated／PUBLIC 對兩張表沒有任何權限', missingTables.length ? 'warn' : ok(f.publicGrants === 0), missingTables.length ? '資料表不存在，無法確認權限（見上一項）' : `權限筆數 ${f.publicGrants}`))

  const p = f.funcPriv || {}
  out.push(item('func-apply', 'rating_apply_replay 只有 service_role 能執行（anon、authenticated 不行）', ok(!missing('apply_replay') && p.applyReplay?.service_role === true && p.applyReplay?.anon === false && p.applyReplay?.authenticated === false),
    unknown('apply_replay') ? `rating_apply_replay ${unknownWhy('apply_replay')}` : missing('apply_replay') ? '函式不存在（20270169 尚未套用？）' : `service_role=${p.applyReplay?.service_role}、anon=${p.applyReplay?.anon}、authenticated=${p.applyReplay?.authenticated}`))
  const ownerMissing = [missing('tick') && 'rating_settle_tick（20270168）', missing('trigger_fn') && 'trg_test_league_inherit_renewal（20270167）'].filter(Boolean)
  const ownerUnknown = [unknown('tick') && `rating_settle_tick ${unknownWhy('tick')}`, unknown('trigger_fn') && `trg_test_league_inherit_renewal ${unknownWhy('trigger_fn')}`].filter(Boolean)
  out.push(item('func-owner-only', 'rating_settle_tick 與續聯盟觸發器函式只有擁有者能執行（service_role 不行）', ok(ownerMissing.length === 0 && ownerUnknown.length === 0 && p.tick?.service_role === false && p.triggerFn?.service_role === false),
    ownerMissing.length || ownerUnknown.length ? [ownerMissing.length ? `函式不存在：${ownerMissing.join('、')}` : '', ownerUnknown.join('；')].filter(Boolean).join('；') : `tick.service_role=${p.tick?.service_role}、triggerFn.service_role=${p.triggerFn?.service_role}`))

  const cron = f.cron
  out.push(item('cron', `排程 rating-settle 存在、active、每天台灣 01:10（${EXPECTED_SCHEDULE}）`, ok(Boolean(cron) && cron.active === true && cron.schedule === EXPECTED_SCHEDULE),
    cron ? `${cron.schedule}、active=${cron.active}` : unknown('cron_job') ? `cron.job ${unknownWhy('cron_job')}` : missing('cron_job') ? '找不到 pg_cron（cron.job 不存在）' : '找不到排程（20270168 尚未套用？）'))
  out.push(item('trigger', '續聯盟自動繼承測試標記的觸發器存在', ok(f.triggerExists === true), f.triggerExists ? 'test_league_inherit_renewal' : '找不到觸發器'))

  const missingVault = VAULT_SECRETS.filter((n) => f.vault?.[n] !== true)
  out.push(item('vault', 'Vault 設定存在（只檢查存在與否，不印內容；cpbl_cron_secret 要與網站的 CPBL_INGEST_SECRET 一致，這一點無法由資料庫檢查，請用推播排程正常運作佐證）', ok(missingVault.length === 0),
    missingVault.length ? (unknown('vault_secrets') ? `vault.secrets ${unknownWhy('vault_secrets')}` : missing('vault_secrets') ? '找不到 Vault（vault.secrets 不存在）' : `缺少：${missingVault.join('、')}`) : VAULT_SECRETS.join('、')))

  const need = [...new Set([...WEEKLY_STAT_COLUMNS])]
  const missingCols = need.filter((c) => !(f.viewColumns || []).includes(c))
  out.push(item('view-columns', 'v_weekly_manager_stats 有實力分需要的欄位（week_start、week_end、week_type、b_pa、b_ab、p_outs 與標準類別）', ok(missingCols.length === 0), missingCols.length ? `缺少：${missingCols.join('、')}` : `${need.length} 個欄位都在`))

  out.push(item('test-league', '測試聯盟名單（test_league）', f.testLeagueCount > 0 ? 'info' : 'warn',
    unknown('test_league') ? `test_league ${unknownWhy('test_league')}` : missing('test_league') ? 'test_league 資料表不存在' : `${f.testLeagueCount} 個（請確認名單正確；2027 新建的全新測試聯盟要在後台「聯盟監控」手動標記）`))
  out.push(item('history-epoch', `歷史表沒有結算日早於 ${epoch} 的列（不回補 2026）`, f.tables?.manager_rating_history === false ? 'warn' : ok(f.historyBeforeEpoch === 0), f.tables?.manager_rating_history === false ? '資料表不存在，無法確認（見「兩張積分資料表存在」）' : `${f.historyBeforeEpoch} 列`))

  if (missingTables.length) out.push(item('ratings-empty', '積分表為空（所有帳號起點 500，第一場結算時才有列）', 'warn', '資料表不存在，無法確認（見「兩張積分資料表存在」）'))
  else if (f.ratingsCount === 0 && f.historyCount === 0) out.push(item('ratings-empty', '積分表為空（所有帳號起點 500，第一場結算時才有列）', 'pass', 'manager_ratings 0 列、manager_rating_history 0 列'))
  else out.push(item('ratings-empty', '積分表為空（所有帳號起點 500，第一場結算時才有列）', f.ratingEnabled ? 'info' : 'warn', `manager_ratings ${f.ratingsCount} 列、manager_rating_history ${f.historyCount} 列、戰績分總和 ${f.ratingsSum}（若是測試留下的資料，開啟前請確認；歷史資料可由重放重建）`))

  const seasonOk = isDate(seasonStart) && seasonStart >= '2027-01-01'
  out.push(item('season-start', '實力分賽季起始日常數 RATING_SEASON_START（src/lib/shared/ratingInputs.js）', seasonOk ? 'info' : 'fail',
    `${seasonStart}（今天 ${f.today}）。請確認不會讀到 2026 的週成績；每個新賽季開始時往後調`))

  if (f.ratingEnabled === true) out.push(item('flag', '總開關 rating_enabled', f.today < seasonStart ? 'warn' : 'info', f.today < seasonStart ? '已開啟，但賽季還沒開始（沒有對戰就什麼都不算，無害）' : '已開啟'))
  else if (unknown('system_settings') || missing('system_settings')) out.push(item('flag', '總開關 rating_enabled 維持關閉（開啟前）', 'warn', unknown('system_settings') ? `system_settings ${unknownWhy('system_settings')}，無法確認開關目前的值` : 'system_settings 資料表不存在，無法確認開關目前的值'))
  else out.push(item('flag', '總開關 rating_enabled 維持關閉（開啟前）', 'pass', f.ratingEnabled === false ? 'value_bool = false' : '沒有這一列（預設關閉）'))

  const r = f.recentRuns || { n: 0, failed: 0, last: null }
  out.push(item('runs', '近 7 天 rating-settle 排程紀錄（部署網站之後，每天應有一筆）', r.n === 0 ? 'warn' : r.failed > 0 ? 'fail' : 'pass',
    r.n === 0 ? '沒有紀錄：網站尚未部署，或排程尚未執行' : `${r.n} 筆、失敗 ${r.failed} 筆、最近一筆 ${r.last}`))
  // 有查詢意外失敗：事實不完整，不能當作通過（上面各項已盡量用「不存在」說明；這一項把原始錯誤列出來）
  const qe = f.queryErrors || []
  if (qe.length) out.push(item('queries', '檢查用的查詢都成功執行', 'fail', qe.map((e) => `${e.id}：${e.message}`).join('；')))
  return out
}

const MARK = { pass: '[x]', fail: '[ ]', warn: '[!]', info: '[i]' }
const LABEL = { pass: '通過', fail: '未通過', warn: '注意', info: '資訊' }

/** 清單式報告（Markdown） */
export function renderReport(checks, { today, enableSql = ENABLE_SQL, disableSql = DISABLE_SQL } = {}) {
  const lines = [`# 積分系統啟用前檢查（${today}）`, '', '> 唯讀檢查（begin read only、結束 rollback），不印連線字串與個資。對照 issue #498 的清單。', '']
  for (const c of checks) lines.push(`- ${MARK[c.status]} **${LABEL[c.status]}**：${c.title}${c.detail ? `\n  - ${c.detail}` : ''}`)
  const fails = checks.filter((c) => c.status === 'fail').length
  const warns = checks.filter((c) => c.status === 'warn').length
  lines.push('', fails ? `**結論：有 ${fails} 項未通過，請不要開啟開關。**` : `**結論：沒有未通過項目${warns ? `（另有 ${warns} 項注意事項，請逐項確認）` : ''}。**`, '')
  lines.push('## 開啟與停用總開關的 SQL（維護者自己在 Supabase SQL Editor 執行；本腳本不會執行）', '', '```sql', '-- 開啟', enableSql, '', '-- 停用（已寫入的戰績分保留，只是停止更新）', disableSql, '```', '')
  return lines.join('\n')
}

/** 有任何「未通過」就回傳 1，否則 0（腳本的結束碼） */
export const exitCodeOf = (checks) => (checks.some((c) => c.status === 'fail') ? 1 : 0)
