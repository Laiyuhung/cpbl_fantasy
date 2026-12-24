import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { readFlag, setFlag } from '@/lib/server/systemFlags'
import { cronJobStatus } from '@/lib/shared/cronHealth'
import { LEGACY_YEARS, SIM_REMARK, tableForYear } from '@/lib/shared/cpblScheduleTables'
import { WEEK_KINDS, validateWeeks, delayFromWeek, planLeagueDelay } from '@/lib/shared/scheduleWeeks'
import { taiwanToday } from '@/lib/shared/taiwanDate'
import * as repo from './repo.js'

// 網站管理的系統設定：三個開關（通知／續開／維護）、季初登錄、開季一軍、排程健康、週次表（schedule_week）與舊賽程順延。
// 呼叫端（route）已經確認是網站管理員。開關的讀寫一律走 systemFlags.js（key 與預設值只寫在那裡）。

/** 讀開關：回傳 { value, updatedAt }；讀取失敗丟錯（管理員要看到真實原因）。 */
export async function getSwitch(name) {
  const { value, updatedAt, error } = await readFlag(name)
  if (error) throw error
  return { value, updatedAt }
}

export async function setSwitch(name, enabled) {
  if (typeof enabled !== 'boolean') throw new ApiError(400, 'enabled 必須是 true 或 false')
  const { error } = await setFlag(name, enabled)
  if (error) throw error
  return enabled
}

export async function listSeasonStartPlayers(kind) {
  const { data, error } = await repo.listPlayerIds(kind)
  if (error) throw error
  return data.map((row) => row.player_id)
}

export async function addSeasonStartPlayer(kind, playerId) {
  if (!playerId) throw new ApiError(400, '缺少球員編號')
  // 開季一軍必須先有季初登錄
  if (kind === 'major') {
    const { data: reg, error: regError } = await repo.findRegistration(playerId)
    if (regError) throw regError
    if (!reg) throw new ApiError(400, '該球員尚未季初登錄，無法設定開季一軍')
  }
  const { data, error } = await repo.insertPlayer(kind, playerId)
  if (error) throw error
  return data[0]
}

export async function removeSeasonStartPlayer(kind, playerId) {
  if (!playerId) throw new ApiError(400, '缺少球員編號')
  const { error } = await repo.deletePlayer(kind, playerId)
  if (error) throw error
}

// 預期外的錯誤（不是 ApiError）記 log 後回固定的中文訊息；ApiError 原樣往外丟（和遷移前各 route 最外層的 catch 相同）
async function serverErrorAs(label, fn, message = () => '伺服器發生錯誤') {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof ApiError) throw e
    console.error(label, e)
    throw new ApiError(500, message(e))
  }
}

// ── 排程健康 ─────────────────────────────────────────────────────────────

// 資料庫還沒套用 migration：PostgREST 找不到函式／檢視（PGRST202、PGRST205）或 Postgres 的 undefined_function／undefined_table（42883、42P01）。
// 沒有 code 的錯誤（舊版 client 或測試）才退回比對訊息；permission denied 等其他錯誤不算，交給 friendlyError。
function isMissingObject(error, name) {
  if (!error) return false
  if (error.code) return ['PGRST202', 'PGRST205', '42883', '42P01'].includes(error.code)
  const msg = error.message || ''
  return msg.includes(name) && /does not exist|schema cache/i.test(msg)
}

/** 每個 pg_cron 排程的狀態，加上 pg_net 回打網站的回應統計。view 還沒建立時回說明訊息。 */
export async function getCronHealth({ db } = {}) {
  const [jobsRes, httpRes] = await Promise.all([repo.listCronHealth(db), repo.getHttpHealth(db)])
  if (jobsRes.error) {
    const missing = isMissingObject(jobsRes.error, 'cron_health')
    throw new ApiError(500, missing ? '資料庫還沒更新，需先執行 supabase/migrations/20270128_cron_health.sql。' : friendlyError(jobsRes.error, undefined, true))
  }
  const jobs = (jobsRes.data || []).map((j) => ({ ...j, status: cronJobStatus(j) }))
  return { jobs, http: httpRes.error ? null : httpRes.data, now: new Date().toISOString() }
}

const CRON_RUNS_DEFAULT = 20
const CRON_RUNS_MAX = 50

/** 單一排程最近幾次的執行紀錄（pg_cron 只留 3 天）；matchup-rollover 另附函式自己回報的業務結果。 */
export async function getCronRuns(jobnameInput, limitInput, { db } = {}) {
  const jobname = typeof jobnameInput === 'string' ? jobnameInput.trim() : ''
  if (!jobname || jobname.length > 100) throw new ApiError(400, '缺少排程名稱')
  const n = Number(limitInput)
  const limit = Number.isInteger(n) && n >= 1 ? Math.min(n, CRON_RUNS_MAX) : CRON_RUNS_DEFAULT
  const [runsRes, bizRes] = await Promise.all([
    repo.listCronRuns(jobname, limit, db),
    jobname === 'matchup-rollover' ? repo.listCronBusinessRuns(jobname, limit, db) : Promise.resolve({ data: [], error: null }),
  ])
  if (runsRes.error) {
    const missing = isMissingObject(runsRes.error, 'cron_recent_runs')
    throw new ApiError(500, missing ? '資料庫還沒更新，需先執行 supabase/migrations/20270161_cron_recent_runs.sql。' : friendlyError(runsRes.error, undefined, true))
  }
  return { jobname, runs: runsRes.data || [], business: bizRes.error ? [] : (bizRes.data || []) }
}

// ── 舊賽程（schedule_date，2026 賽季）整批順延一週 ─────────────────────────

// 日期字串加天數（沿用遷移前 route 的寫法，回傳 YYYY-MM-DD）
function addDaysToDate(dateValue, days) {
  if (!dateValue) return null
  const d = new Date(dateValue)
  d.setDate(d.getDate() + days)
  return d.toISOString().split('T')[0]
}

/** 第 affectedWeek 週之後的全站賽程日期、各聯盟賽程與對戰日期全部 +7 天。 */
export async function delayLegacySchedule(affectedWeekInput, { db } = {}) {
  return serverErrorAs('[Admin Schedule Delay API] Error:', async () => {
    const affectedWeek = Number(affectedWeekInput)
    if (!Number.isInteger(affectedWeek) || affectedWeek < 1) throw new ApiError(400, 'affectedWeek 必須是大於等於 1 的整數')

    let scheduleDateUpdated = 0
    let leagueScheduleUpdated = 0
    let leagueMatchupsUpdated = 0
    let matchupsDateFieldMode = 'start_date/end_date'

    const { data: scheduleDateRows, error: scheduleDateError } = await repo.listScheduleDateAfter(affectedWeek, db)
    if (scheduleDateError) throw new ApiError(500, '讀取賽程日期失敗')
    if (scheduleDateRows && scheduleDateRows.length > 0) {
      const updated = scheduleDateRows.map((r) => ({ week_id: r.week_id, week_start: addDaysToDate(r.week_start, 7), week_end: addDaysToDate(r.week_end, 7) }))
      const { error } = await repo.upsertScheduleDate(updated, db)
      if (error) throw new ApiError(500, '更新賽程日期失敗')
      scheduleDateUpdated = updated.length
    }

    const { data: leagueScheduleRows, error: leagueScheduleError } = await repo.listLeagueScheduleAfter(affectedWeek, db)
    if (leagueScheduleError) throw new ApiError(500, '讀取聯盟賽程資料失敗')
    if (leagueScheduleRows && leagueScheduleRows.length > 0) {
      const updated = leagueScheduleRows.map((r) => ({ id: r.id, week_start: addDaysToDate(r.week_start, 7), week_end: addDaysToDate(r.week_end, 7) }))
      const { error } = await repo.upsertLeagueSchedule(updated, db)
      if (error) throw new ApiError(500, '更新聯盟賽程資料失敗')
      leagueScheduleUpdated = updated.length
    }

    // league_matchups 的日期欄位：先試 start_date／end_date，讀不到再退回舊的 week_start／week_end
    let matchupsRows = null
    let matchupsError = null
    const byStart = await repo.listLeagueMatchupsAfter(affectedWeek, 'start_date, end_date', db)
    if (byStart.error) {
      const byWeek = await repo.listLeagueMatchupsAfter(affectedWeek, 'week_start, week_end', db)
      matchupsRows = byWeek.data
      matchupsError = byWeek.error
      matchupsDateFieldMode = 'week_start/week_end'
    } else {
      matchupsRows = byStart.data
      matchupsDateFieldMode = 'start_date/end_date'
    }
    if (matchupsError) throw new ApiError(500, '讀取聯盟對戰資料失敗')
    if (matchupsRows && matchupsRows.length > 0) {
      const updated = matchupsDateFieldMode === 'start_date/end_date'
        ? matchupsRows.map((r) => ({ id: r.id, start_date: addDaysToDate(r.start_date, 7), end_date: addDaysToDate(r.end_date, 7) }))
        : matchupsRows.map((r) => ({ id: r.id, week_start: addDaysToDate(r.week_start, 7), week_end: addDaysToDate(r.week_end, 7) }))
      const { error } = await repo.upsertLeagueMatchups(updated, db)
      if (error) throw new ApiError(500, '更新聯盟對戰資料失敗')
      leagueMatchupsUpdated = updated.length
    }

    return {
      message: `第 ${affectedWeek} 週之後的賽程已全部順延 1 週（+7 天）`,
      affectedWeek,
      updated: {
        schedule_date: scheduleDateUpdated,
        league_schedule: leagueScheduleUpdated,
        league_matchups: leagueMatchupsUpdated,
        league_matchups_date_mode: matchupsDateFieldMode,
      },
    }
  })
}

// ── 週次表 schedule_week（2027 起；2026 賽季還在舊的 schedule_date / add_date，不從這裡改）──────

/** 賽季參數：整數、2000～2200，而且不是還在舊表的賽季（LEGACY_YEARS）。不合法丟 400。 */
export function parseScheduleSeason(v) {
  const season = Number(v)
  if (!Number.isInteger(season) || season < 2000 || season > 2200) throw new ApiError(400, '賽季不正確')
  if (LEGACY_YEARS.includes(season)) throw new ApiError(400, `${season} 賽季的週次還在舊的 schedule_date / add_date，不能從這裡修改`)
  return season
}

async function loadSeasonWeeks(season, db) {
  const { data, error } = await repo.listScheduleWeeks(season, db)
  if (error) throw new Error(error.message)
  return { matchup: (data || []).filter((r) => r.kind === 'matchup'), add: (data || []).filter((r) => r.kind === 'add') }
}

/** GET：{ season, matchup, add, range? }（withRange：另外附上該賽季例行賽第一天與最後一天，產生初稿用） */
export async function getScheduleWeeks(seasonInput, { withRange = false, db } = {}) {
  const season = parseScheduleSeason(seasonInput)
  return serverErrorAs('[Schedule Weeks API] GET error:', async () => {
    const data = await loadSeasonWeeks(season, db)
    const range = withRange ? await repo.seasonRegularRange(season, tableForYear(season), SIM_REMARK, db) : undefined
    return { season, ...data, range }
  }, (e) => `讀取失敗：${friendlyError(e, undefined, true)}（資料表 schedule_week 建好了嗎？）`)
}

/** PUT：整組取代該賽季、該種類的週次（先全部驗證，過了才寫入）。回傳 { season, matchup, add, warnings } */
export async function replaceScheduleWeeks(body, { db } = {}) {
  return serverErrorAs('[Schedule Weeks API] PUT error:', async () => {
    const season = parseScheduleSeason(body.season)
    const kind = body.kind
    if (!WEEK_KINDS.includes(kind)) throw new ApiError(400, '種類不正確')
    const weeks = (Array.isArray(body.weeks) ? body.weeks : []).map((w) => ({
      week_id: Number(w.week_id),
      week_start: w.week_start,
      week_end: w.week_end,
      label: (w.label || '').trim() || null,
      matchup_week_id: kind === 'add' && w.matchup_week_id !== null && w.matchup_week_id !== undefined && w.matchup_week_id !== '' ? Number(w.matchup_week_id) : null,
    }))

    const current = await loadSeasonWeeks(season, db)
    const check = validateWeeks(weeks, { kind, matchupWeeks: current.matchup })
    if (check.errors.length > 0) throw new ApiError(400, check.errors[0], { rowErrors: check.rowErrors })

    // 拿掉的對戰週，不能還有異動週指向它
    if (kind === 'matchup') {
      const keep = new Set(weeks.map((w) => w.week_id))
      const dropped = new Set(current.matchup.map((m) => m.week_id).filter((id) => !keep.has(id)))
      const orphans = current.add.filter((a) => a.matchup_week_id !== null && dropped.has(a.matchup_week_id))
      if (orphans.length > 0) throw new ApiError(409, `對戰週 ${[...new Set(orphans.map((a) => a.matchup_week_id))].join('、')} 還有異動週指向它，請先到「異動週」改掉所屬對戰週再刪除`)
    }

    // 先寫入（新增／更新），再刪掉不在清單裡的；這樣中途失敗最多是多留舊資料，不會變空
    const now = new Date().toISOString()
    const { error: upsertError } = await repo.upsertScheduleWeeks(weeks.map((w) => ({ season, kind, ...w, updated_at: now })), db)
    if (upsertError) throw new ApiError(500, `儲存失敗：${friendlyError(upsertError, undefined, true)}`)
    const { error: delError } = await repo.deleteScheduleWeeksExcept(season, kind, weeks.map((w) => w.week_id), db)
    if (delError) throw new ApiError(500, `新的週次已儲存，但刪除多餘的週次失敗：${friendlyError(delError, undefined, true)}`)

    const data = await loadSeasonWeeks(season, db)
    return { season, ...data, warnings: check.warnings }
  })
}

// 已建立、還沒結束的聯盟（賽程落在該賽季）逐一算出這次順延會怎麼改自己的賽程；算不出來的列出原因。
// 每個聯盟的補賽（預備）週不一樣，所以各自用自己的補賽週；已經有結果或已開打的週不碰。
async function planLeagues(season, origFrom, db) {
  const { data: sched, error } = await repo.listLeagueScheduleInSeason(season, db)
  if (error) throw new Error(error.message)
  const ids = [...new Set((sched || []).map((r) => r.league_id))]
  if (ids.length === 0) return []
  const [{ data: leagues }, { data: statuses }, { data: matchups }] = await Promise.all([
    repo.listLeagueNames(ids, db),
    repo.listLeagueStatuses(ids, db),
    repo.listLeagueMatchupResults(ids, db),
  ])
  const nameOf = new Map((leagues || []).map((l) => [l.league_id, l.league_name]))
  const statusOf = new Map((statuses || []).map((s) => [s.league_id, s.status]))
  const today = taiwanToday()
  return ids.map((id) => {
    const weeks = (sched || []).filter((r) => r.league_id === id).sort((a, b) => a.week_number - b.week_number)
    const base = { league_id: id, name: nameOf.get(id) || id, status: statusOf.get(id) || null }
    if (base.status === 'finished') return { ...base, skip: '聯盟已結束' }
    const plan = planLeagueDelay(weeks, origFrom)
    if (plan.skip) return { ...base, skip: plan.skip }
    const mine = (matchups || []).filter((m) => m.league_id === id)
    if (mine.some((m) => m.week_number === plan.consumeWeek)) return { ...base, skip: `補賽週（第 ${plan.consumeWeek} 週）已經有對戰資料` }
    // 要延長的那一週可以已經開打（只是把結束日往後延）；但它不能已出結果，後面被往後推的週也不能已經開始
    if (mine.some((m) => m.week_number === plan.fromWeek && (m.winner_manager_id || m.is_tie))) return { ...base, skip: `第 ${plan.fromWeek} 週已經出結果` }
    const started = weeks.find((w) => w.week_number > plan.fromWeek && w.week_number <= plan.consumeWeek && w.week_start <= today)
    if (started) return { ...base, skip: `第 ${started.week_number} 週已經開始（${started.week_start}），不能往後推` }
    const decided = mine.find((m) => m.week_number > plan.fromWeek && m.week_number <= plan.consumeWeek && (m.winner_manager_id || m.is_tie))
    if (decided) return { ...base, skip: `第 ${decided.week_number} 週已經出結果` }
    return { ...base, from_week: plan.fromWeek, consume_week: plan.consumeWeek, changes: plan.changes, renumbered: plan.renumbered, map: plan.map }
  })
}

/**
 * POST：第 week_id 週借下一週的結束日，到 consume_week_id 之前的週全部順延（W11 用 W12 的日期…）。
 *   全站週次表只是日曆：預設用掉最後一週（consume_week_id 省略時），日期往前補、最後一列刪除。補賽（預備）週每個聯盟不同，由 planLeagues 各自用自己的。
 *   異動週的日期不動，只把「所屬對戰週」改成現在涵蓋它的那一週。
 *   已建立的聯盟：回傳 leagues（每個聯盟自己的補賽週當被用掉的那一週，不能改的附原因）；帶 league_ids 就一併改這些聯盟自己的賽程與對戰（league_schedule / league_matchups）。
 *   dry: true 只回傳會怎麼改，不寫入。
 */
export async function delayScheduleWeeks(body, { db } = {}) {
  return serverErrorAs('[Schedule Weeks API] POST error:', async () => {
    const season = parseScheduleSeason(body.season)
    const current = await loadSeasonWeeks(season, db)
    // 全站週次表只是日曆：沒指定就用掉最後一週（日期往前補、最後一列刪除）；補賽週是各聯盟自己的事（見 planLeagues）
    const lastWeek = [...current.matchup].sort((a, b) => a.week_start.localeCompare(b.week_start)).pop()
    const result = delayFromWeek(current.matchup, body.week_id, { consumeWeekId: body.consume_week_id ?? lastWeek?.week_id })
    if (result.error) throw new ApiError(400, result.error)

    const newMatchup = result.weeks.map((w) => ({ week_id: Number(w.week_id), week_start: w.week_start, week_end: w.week_end, label: w.label || null, matchup_week_id: null }))
    const check = validateWeeks(newMatchup, { kind: 'matchup' })
    if (check.errors.length > 0) throw new ApiError(400, check.errors[0], { rowErrors: check.rowErrors })

    // 異動週的日期完全不動（Add 次數的重設週期是實際日曆週）；只把「所屬對戰週」改成現在涵蓋它的那一週，
    // 一週跨在兩個對戰週中間（或不在任何對戰週內）就先不指定所屬對戰週。
    const owner = (a) => {
      const m = newMatchup.find((w) => a.week_start >= w.week_start && a.week_end <= w.week_end)
      return m ? m.week_id : null
    }
    const reassigned = current.add
      .map((a) => ({ ...a, new_owner: owner(a) }))
      .filter((a) => (a.matchup_week_id === null || a.matchup_week_id === undefined ? null : Number(a.matchup_week_id)) !== a.new_owner)
    const response = {
      season, changes: result.changes, removed: result.removed, renumbered: result.renumbered,
      add_reassigned: reassigned.length, add_unassigned: reassigned.filter((a) => a.new_owner === null).length, warnings: check.warnings,
    }
    // 已建立的聯盟：用「順延前」全站那一週的日期去各聯盟的賽程裡找對應的那一週
    const origFromWeek = current.matchup.find((w) => Number(w.week_id) === Number(body.week_id))
    const leaguePlans = await planLeagues(season, { start: origFromWeek.week_start, end: origFromWeek.week_end }, db)
    const leagueView = leaguePlans.map(({ map, ...rest }) => rest)
    if (body.dry) return { ...response, dry: true, leagues: leagueView }

    // 異動週先改成不指向對戰週（對戰週會重新編號，避免中間狀態指到錯的週），對戰週寫好之後再指定新的所屬
    const now = new Date().toISOString()
    const addRows = (rows) => rows.map((a) => ({ season, kind: 'add', week_id: a.week_id, week_start: a.week_start, week_end: a.week_end, label: a.label, matchup_week_id: a.matchup_week_id, updated_at: now }))
    if (current.add.length > 0) {
      const { error: e0 } = await repo.upsertScheduleWeeks(addRows(current.add.map((a) => ({ ...a, matchup_week_id: null }))), db)
      if (e0) throw new ApiError(500, `儲存失敗：${friendlyError(e0, undefined, true)}`)
    }
    const { error: mErr } = await repo.upsertScheduleWeeks(newMatchup.map((w) => ({ season, kind: 'matchup', ...w, updated_at: now })), db)
    if (mErr) throw new ApiError(500, `儲存失敗：${friendlyError(mErr, undefined, true)}（異動週的所屬對戰週暫時被清空，請重新操作或到異動週重新指定）`)
    const { error: delErr } = await repo.deleteScheduleWeeksExcept(season, 'matchup', newMatchup.map((w) => w.week_id), db)
    if (delErr) throw new ApiError(500, `對戰週已順延，但移除用掉的準備週失敗：${friendlyError(delErr, undefined, true)}`)
    if (current.add.length > 0) {
      const finalAdd = current.add.map((a) => ({ ...a, matchup_week_id: owner(a) }))
      const { error: aErr } = await repo.upsertScheduleWeeks(addRows(finalAdd), db)
      if (aErr) throw new ApiError(500, `對戰週已順延，但更新異動週的所屬對戰週失敗：${friendlyError(aErr, undefined, true)}`)
    }
    // 勾選的聯盟各自改自己的賽程（每個聯盟在資料庫裡是一個交易，失敗的只影響那一個）
    const chosen = new Set(Array.isArray(body.league_ids) ? body.league_ids : [])
    const leagueResults = []
    for (const lp of leaguePlans) {
      if (!chosen.has(lp.league_id)) continue
      if (lp.skip) { leagueResults.push({ league_id: lp.league_id, name: lp.name, ok: false, error: lp.skip }); continue }
      const { error: rpcErr } = await repo.applyLeagueScheduleDelay(lp.league_id, lp.consume_week, lp.map, db)
      leagueResults.push(rpcErr
        ? { league_id: lp.league_id, name: lp.name, ok: false, error: /apply_league_schedule_delay/.test(rpcErr.message || '') && /find|exist|schema cache/i.test(rpcErr.message || '') ? '資料庫函式還沒建立，請先執行 20270110_league_schedule_delay.sql' : friendlyError(rpcErr, undefined, true) }
        : { league_id: lp.league_id, name: lp.name, ok: true })
    }
    const data = await loadSeasonWeeks(season, db)
    return { ...response, ...data, leagues: leagueView, league_results: leagueResults }
  })
}
