import 'server-only'
import { ApiError, friendlyError } from '@/lib/shared/apiError'
import { SIM_REMARK, CURRENT_TABLE, CPBL_TEAMS, STAGES, kindCodeOf, tableForDate, tableForYear, tablesForRange } from '@/lib/shared/cpblScheduleTables'
import { taiwanDateTimeToUtc, taiwanDateOfMs, addTaiwanDays, getTaiwanDateString } from '@/lib/shared/taiwanDate'
import { sanitizeSearch, isIsoDate } from '@/lib/shared/queryInput'
import { cleanOriginalName, resolvePlayerNames, cleanEnglishLastName, englishLastNameError } from '@/lib/shared/playerNames'
import { parseWaiverDays } from '@/lib/shared/waiver'
import { viewerSeesTestData } from '@/lib/server/testData'
import { getTeamHistory, teamOn, invalidateTeamHistory } from '@/lib/server/playerTeams'
import { majorGamesOn, rowBelongsTo, isMissingColumn } from '@/lib/server/lineupGames'
import * as repo from './repo.js'
import { decorateGames, storedMap, summarizeIngest } from './cpblBoxGames.js'
import { manualIngest, ingestToday, ingestBackfill } from './cpblIngest.js'
import { buildStatus, validateConfig, runLiveTick, loadConfig, planNow } from './cpblLiveSync.js'
import { runTransTick, buildTransStatus, setTransAutoEnabled, normalizeTeam, mapAction, parseDate } from './cpblTransSync.js'
import { usingScrapeDo } from './cpblLive.js'
import { buildTeamText } from './cpblBoxText.js'

// CPBL 資料匯入與數據登錄（後台）＋玩家端讀官網數據的業務規則。
// 抓官網、即時同步、升降登錄的引擎在同一個資料夾（cpblIngest／cpblLiveSync／cpblTransSync…），這裡把它們接上正式資料庫。

const isMissingTable = (e) => e && (e.code === '42P01' || e.code === 'PGRST205')

// ── 官網 box：比賽清單與寫入狀況（後台）─────────────────────────────────

/** 全部賽季的比賽（含官網 box 網址與狀態）。 */
async function loadDecoratedGames({ withStored }) {
  const { data: rows, error } = await repo.listScheduleGames()
  if (error) throw error
  const games = rows.map((g) => ({ ...g, source_table: 'cpbl_schedule' }))
  if (!withStored) return decorateGames(games)
  const { data: stored, error: stErr } = await repo.listStoredBoxes()
  if (stErr && !isMissingTable(stErr)) throw stErr // 資料表還沒建立（尚未執行 20261204）：當作都還沒抓
  return decorateGames(games, storedMap(stored))
}

/**
 * 後台比賽清單。q：{ season, kind, status, team, from, to }（都可省略）。
 * 回傳 { total, seasons, counts: { bySeason, byStatus }, games }（counts 不受篩選影響，給畫面顯示總數）。
 */
export async function listBoxGames(q = {}) {
  const all = await loadDecoratedGames({ withStored: true })
  const season = q.season ? Number(q.season) : null
  const { kind, status, team, from, to } = q
  const games = all.filter((g) =>
    (!season || g.season === season) && (!kind || g.kindCode === kind) && (!status || g.status === status) &&
    (!team || g.home === team || g.away === team) && (!from || g.date >= from) && (!to || g.date <= to))

  const bySeason = {}, byStatus = {}
  for (const g of all) {
    const s = (bySeason[g.season] ||= { total: 0, A: 0, G: 0, D: 0 })
    s.total++; s[g.kindCode]++
    byStatus[g.status] = (byStatus[g.status] || 0) + 1
  }
  return { total: games.length, seasons: Object.keys(bySeason).map(Number).sort(), counts: { bySeason, byStatus }, games }
}

/** 官網比賽數據「寫入資料庫」的狀況（只讀資料庫，不打官網）。 */
export async function getIngestSummary() {
  const all = await loadDecoratedGames({ withStored: false })
  const { data: rows, error } = await repo.listBoxscoreStatus()
  if (error) {
    if (isMissingTable(error)) return { tableMissing: true, serverTime: new Date().toISOString() }
    throw error
  }
  const { data: state, error: stErr } = await repo.getBoxScrapeState()
  if (stErr && !isMissingTable(stErr)) throw stErr
  return summarizeIngest(all, rows, state)
}

/**
 * 後台手動抓一場（會真的打官網）。回傳 manualIngest 的結果：{ status（HTTP 狀態碼）, outcome, message, ... }。
 * usageSource：Scrape.do 用量紀錄的來源。
 */
export function manualIngestGame(body, { usageSource = 'admin_box_ingest' } = {}) {
  return manualIngest(repo.engineDb(), body, { usageSource })
}

// ── 即時同步（後台監控）───────────────────────────────────────────────
export const getLiveSyncStatus = () => buildStatus(repo.engineDb())

/** 更新即時同步設定（部分欄位即可），回傳更新後的狀態。 */
export async function saveLiveSyncConfig(userId, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, '請求內容格式不正確')
  const { value, error } = validateConfig(body)
  if (error) throw new ApiError(400, error)
  if (!Object.keys(value).length) throw new ApiError(400, '沒有要更新的設定')
  const { error: upErr } = await repo.upsertLiveConfig({ id: 1, ...value, updated_at: new Date().toISOString(), updated_by: userId })
  if (upErr) throw upErr
  return buildStatus(repo.engineDb())
}

/**
 * 後台操作：dry（試算，不打官網）／run（立刻執行一輪）／clear_block（解除官網斷路器）。
 * 回傳 { result }（dry、run）或 {}（clear_block）；run 的成敗由 result.status 判斷。
 */
export async function liveSyncAction(action) {
  if (action === 'dry') return { result: await runLiveTick(repo.engineDb(), { trigger: 'manual', dryRun: true }) }
  if (action === 'run') return { result: await runLiveTick(repo.engineDb(), { trigger: 'manual' }) }
  if (action === 'clear_block') {
    const { error } = await repo.clearBoxBlock(new Date().toISOString())
    if (error) throw error
    return {}
  }
  throw new ApiError(400, '不認得的操作')
}

// ── 玩家端：讀資料庫裡的官網數據 ───────────────────────────────────────

/** 一場比賽的官網數據（只讀資料庫，絕對不打官網）。query：{ year, kindCode, gameSno } 原始字串。 */
export async function getStoredLiveBox(query) {
  const year = Number(query.year)
  const kindCode = String(query.kindCode || 'A').toUpperCase()
  const gameSno = Number(query.gameSno)
  if (!Number.isInteger(year) || year < 1990 || year > 2100) throw new ApiError(400, 'year 格式不正確')
  if (!/^[A-Z]$/.test(kindCode)) throw new ApiError(400, 'kindCode 格式不正確')
  if (!Number.isInteger(gameSno) || gameSno < 1 || gameSno > 9999) throw new ApiError(400, 'gameSno 格式不正確')
  const { data: row, error } = await repo.findStoredBox(year, kindCode, gameSno)
  if (error) throw error
  if (!row?.data) throw new ApiError(404, '這場比賽還沒有數據（比賽開打後會每 5 分鐘更新一次）', { pending: true })
  return { ...row.data, stored: { finished: row.finished, fetchedAt: row.fetched_at } }
}

/** 一場比賽已登錄的打者／投手成績（模擬賽程只有測試聯盟與網站管理員看得到）。 */
export async function getGameStats(uuid, leagueId) {
  if (!uuid || !/^[0-9a-f-]{36}$/i.test(uuid)) throw new ApiError(400, 'uuid 格式不正確')
  const notYet = () => new ApiError(404, '這場比賽還沒有登錄數據', { pending: true })
  const { data: sch } = await repo.findScheduleRemark(uuid)
  if (sch?.remark === SIM_REMARK && !(await viewerSeesTestData(leagueId))) throw notYet()
  const [bat, pit] = await Promise.all([repo.listGameBatting(uuid), repo.listGamePitching(uuid)])
  if (bat.error) throw bat.error
  if (pit.error) throw pit.error
  if (!bat.data?.length && !pit.data?.length) throw notYet()
  return { batters: bat.data || [], pitchers: pit.data || [] }
}

// 「即時數據」模式的前端抓取節奏（和後台爬官網的頻率一致）
const ACTIVE = new Set(['pre', 'live', 'post', 'stalled', 'minor'])
const PHASE_ORDER = ['live', 'pre', 'post', 'stalled', 'minor']

/** 回傳 { active, phase, intervalSec, wakeAt?, nextAt?, fetchedAt }（見 /api/cpbl/box-cadence 的說明）。 */
export async function getBoxCadence(now = new Date()) {
  const db = repo.engineDb()
  const cfg = await loadConfig(db)
  const plans = await planNow(db, cfg, now)
  const fetchedAt = plans.reduce((m, p) => (p.row?.fetched_at && p.row.fetched_at > m ? p.row.fetched_at : m), '') || null
  const active = plans.filter((p) => ACTIVE.has(p.phase))

  let body
  if (!cfg.enabled) {
    body = { active: false, phase: 'off', intervalSec: null, wakeAt: null }
  } else if (active.length) {
    const intervalMin = Math.min(...active.map((p) => p.intervalMin))
    const phase = PHASE_ORDER.find((ph) => active.some((p) => p.phase === ph)) || active[0].phase
    const nextAt = active.map((p) => p.nextAt).filter(Boolean).sort()[0] || null
    body = { active: true, phase, intervalSec: intervalMin * 60, nextAt }
  } else {
    const waiting = plans.filter((p) => p.phase === 'waiting' && p.nextAt).map((p) => Date.parse(p.nextAt)).sort((a, b) => a - b)[0]
    body = { active: false, phase: waiting ? 'waiting' : 'idle', intervalSec: null, wakeAt: waiting ? new Date(waiting).toISOString() : null }
  }
  return { ...body, fetchedAt }
}

// ── 排程（/api/cron/cpbl-ingest）────────────────────────────────────────
// 排程密鑰由 route 檢查；這裡只把引擎接上正式資料庫，回傳值與參數和引擎相同。
export const cronLiveTick = (opts) => runLiveTick(repo.engineDb(), opts)
export const cronTransTick = (opts) => runTransTick(repo.engineDb(), opts)
export const cronIngestToday = (opts) => ingestToday(repo.engineDb(), opts)
export const cronIngestBackfill = (opts) => ingestBackfill(repo.engineDb(), opts)

// 資料庫錯誤 → 500，訊息照舊（中文說明＋管理員看得到的原始訊息）
const dbFail = (error, fallback, prefix = '') => new ApiError(500, prefix + friendlyError(error, fallback, true))

// ════════════════════════════════════════════════════════════════════
// 後台中職賽程（/api/admin/cpbl-schedule、/bulk、/score）
// 輸入的日期時間都是台灣時間，資料庫存 UTC timestamp。
// ════════════════════════════════════════════════════════════════════
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_RE = /^\d{2}:\d{2}$/
const EDITABLE = ['game_no', 'date', 'time', 'away', 'home', 'stadium', 'major_game', 'stage', 'is_postponed', 'remark', 'away_team_score', 'home_team_score']
const toUtc = (date, time) => taiwanDateTimeToUtc(date, time).toISOString()
const twHHmm = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Taipei' })
const gameLabel = (g) => `${g.date} #${g.game_no}（${g.away} @ ${g.home}）`
const hasScore = (g) => g.away_team_score !== null || g.home_team_score !== null

async function findGame(uuid) {
  const { data } = await repo.findScheduleGame(CURRENT_TABLE, uuid)
  return data ? { table: CURRENT_TABLE, row: data } : null
}
async function siblingsOf(table, g) {
  const { data } = await repo.listScheduleSiblings(table, g)
  return data || []
}

function validateGame(g, label = '') {
  const at = label ? `${label}：` : ''
  if (!DATE_RE.test(g.date || '')) return `${at}日期格式不正確`
  if (!TIME_RE.test(g.time || '')) return `${at}時間格式不正確`
  if (!CPBL_TEAMS.includes(g.home) || !CPBL_TEAMS.includes(g.away)) return `${at}請選擇主隊與客隊`
  if (g.home === g.away) return `${at}主隊與客隊不能是同一隊`
  if (!Number.isInteger(Number(g.game_no)) || Number(g.game_no) < 1) return `${at}場次編號必須是正整數`
  if (g.stage && !STAGES.includes(g.stage)) return `${at}賽事階段不正確`
  return null
}

/**
 * 後台賽程查詢。q 是網址參數（URLSearchParams 或同樣有 get() 的物件）：
 *   next_no=1&year&major&stage → { next_no, used }（最小的還沒用過的場次編號）
 *   open_postponed=1&year      → { data }（還沒有補賽的延賽）
 *   related=<uuid>             → { data }（同一場的所有列：原賽事＋補賽）
 *   date | from&to             → { data }（預設今天前後 30 天）
 */
export async function querySchedule(q) {
  if (q.get('next_no')) {
    const year = Number(q.get('year'))
    if (!Number.isInteger(year)) throw new ApiError(400, '年度不正確')
    const { data, error } = await repo.listScheduleGameNos(tableForYear(year), year, { minor: q.get('major') === 'false', spring: q.get('stage') === 'spring_training' })
    if (error) throw dbFail(error)
    const used = [...new Set((data || []).map((r) => Number(r.game_no)))].sort((a, b) => a - b)
    const usedSet = new Set(used)
    let next = 1
    while (usedSet.has(next)) next++
    return { next_no: next, used }
  }

  if (q.get('open_postponed')) {
    const year = Number(q.get('year'))
    if (!Number.isInteger(year)) throw new ApiError(400, '年度不正確')
    const { data, error } = await repo.listScheduleYear(tableForYear(year), year)
    if (error) throw dbFail(error)
    const keyOf = (g) => [g.game_no, g.home, g.away, g.major_game !== false, g.stage === 'spring_training'].join('|')
    const hasActive = new Set((data || []).filter((g) => !g.is_postponed).map(keyOf))
    const open = (data || []).filter((g) => g.is_postponed && !hasActive.has(keyOf(g))).sort((a, b) => a.date.localeCompare(b.date) || a.game_no - b.game_no)
    return { data: open }
  }

  if (q.get('related')) {
    const found = await findGame(q.get('related'))
    if (!found) throw new ApiError(404, '找不到這場賽事')
    return { data: await siblingsOf(found.table, found.row) }
  }

  let from = q.get('from')
  let to = q.get('to')
  const date = q.get('date')
  if (date) { from = date; to = date }
  if (!from || !to) {
    const d = (n) => taiwanDateOfMs(Date.now() + n * 86400000)
    from = d(-30); to = d(30)
  }
  if (!DATE_RE.test(from) || !DATE_RE.test(to)) throw new ApiError(400, '日期格式不正確')
  const out = []
  for (const table of tablesForRange(from, to)) {
    const { data, error } = await repo.listScheduleRange(table, from, to)
    if (error) throw dbFail(error)
    out.push(...(data || []))
  }
  return { data: out }
}

/** 新增賽事（一次多場；任何一場不合規就整批不新增）。回傳 { count }。 */
export async function createScheduleGames(body) {
  const { schedules } = body
  if (!Array.isArray(schedules) || schedules.length === 0) throw new ApiError(400, '沒有要新增的賽事')

  const rows = []
  for (let i = 0; i < schedules.length; i++) {
    const g = schedules[i]
    const err = validateGame(g, `第 ${i + 1} 筆`)
    if (err) throw new ApiError(400, err)
    rows.push({
      game_no: Number(g.game_no),
      date: g.date,
      time: toUtc(g.date, g.time),
      away: g.away,
      home: g.home,
      stadium: g.stadium || null,
      major_game: g.major_game !== false,
      stage: g.stage || 'regular_season',
      is_postponed: false,
      // 獨立新增的補賽：備註固定記「補賽」（月曆靠它標示【補】）；有指定原延賽就連結過去
      ...(g.is_makeup ? { remark: '補賽', original_schedule_uuid: g.original_schedule_uuid || null } : {}),
    })
  }

  // 連結原延賽的補賽：原賽事必須是同一場的延賽、同一張表、還沒有補賽
  const linked = rows.filter((r) => r.original_schedule_uuid)
  if (new Set(linked.map((r) => r.original_schedule_uuid)).size !== linked.length) throw new ApiError(400, '同一場延賽不能同時新增兩場補賽')
  for (const r of linked) {
    const orig = await findGame(r.original_schedule_uuid)
    const at = gameLabel(r)
    if (!orig) throw new ApiError(404, `${at}：找不到要補的那場延賽，請重新整理後再試`)
    if (String(orig.row.date).slice(0, 4) !== String(r.date).slice(0, 4)) throw new ApiError(400, `${at}：補賽日期和原延賽不在同一個年度，不能連結`)
    if (!orig.row.is_postponed) throw new ApiError(400, `${at}：原賽事不是延賽狀態`)
    if (Number(orig.row.game_no) !== Number(r.game_no) || orig.row.home !== r.home || orig.row.away !== r.away
      || (orig.row.major_game !== false) !== (r.major_game !== false) || (orig.row.stage === 'spring_training') !== (r.stage === 'spring_training')) {
      throw new ApiError(400, `${at}：和原延賽的場次、隊伍、軍別或階段不一致`)
    }
    const sibs = await siblingsOf(orig.table, orig.row)
    const active = sibs.find((s) => !s.is_postponed)
    if (active) throw new ApiError(409, `${at}：這場延賽已經有補賽（${active.date}），請到月曆點那場補賽去編輯`)
  }

  // 依年度分到對應的資料表，並擋掉「同一天同場次同隊伍」的重複
  const byTable = new Map()
  for (const r of rows) {
    const t = tableForDate(r.date)
    if (!byTable.has(t)) byTable.set(t, [])
    byTable.get(t).push(r)
  }
  const keyOf = (r) => [r.date, r.game_no, r.home, r.away, r.major_game !== false, r.stage === 'spring_training'].join('|')
  for (const [table, list] of byTable) {
    const dates = [...new Set(list.map((r) => r.date))]
    const { data: existing, error: exErr } = await repo.listScheduleKeysOnDates(table, dates)
    if (exErr) throw dbFail(exErr)
    const have = new Set((existing || []).filter((e) => !e.is_postponed).map(keyOf))
    const dup = list.find((r) => have.has(keyOf(r)))
    if (dup) throw new ApiError(409, `${dup.date} 的 #${dup.game_no}（${dup.away} @ ${dup.home}）已經存在，沒有新增任何賽事`)
  }

  let count = 0
  for (const [table, list] of byTable) {
    const { data, error } = await repo.insertScheduleGames(table, list)
    if (error) throw dbFail(error, '資料庫發生未知錯誤')
    count += data.length
  }
  return { count }
}

/**
 * 修改一場賽事（可同時改期：reschedule { date, time, stadium? } 會新增補賽並把原賽事標成延賽）。
 * 回傳 { data, newGame, warning }。
 */
export async function updateScheduleGame(body) {
  const { uuid, updates = {}, reschedule } = body
  if (!uuid) throw new ApiError(400, '缺少賽事 uuid')

  const found = await findGame(uuid)
  if (!found) throw new ApiError(404, '找不到這場賽事')
  const { table, row } = found

  // 只允許改這些欄位（前端若多送了別的欄位，例如改期用的暫存欄位，一律忽略）
  const patch = {}
  for (const k of EDITABLE) if (k in updates) patch[k] = updates[k]
  if ('stadium' in patch && !patch.stadium) patch.stadium = null
  if ('remark' in patch && !patch.remark) patch.remark = null

  // 日期／時間：HH:mm 要配上日期（沒給日期就用原本的）；只改日期時，時間跟著搬到新日期
  const newDate = patch.date || row.date
  if (patch.date && !DATE_RE.test(patch.date)) throw new ApiError(400, '日期格式不正確')
  if (patch.date && String(patch.date).slice(0, 4) !== String(row.date).slice(0, 4)) throw new ApiError(400, '賽事不能改到不同年度；請在新年度重新新增，並刪除這一場')
  if (patch.time !== undefined) {
    if (TIME_RE.test(patch.time)) patch.time = toUtc(newDate, patch.time)
    else if (!/^\d{4}-\d{2}-\d{2}T/.test(patch.time)) throw new ApiError(400, '時間格式不正確')
  } else if (patch.date && patch.date !== row.date && row.time) {
    patch.time = toUtc(patch.date, twHHmm(row.time))
  }
  if ('home' in patch || 'away' in patch) {
    const h = patch.home ?? row.home, a = patch.away ?? row.away
    if (!CPBL_TEAMS.includes(h) || !CPBL_TEAMS.includes(a) || h === a) throw new ApiError(400, '主隊與客隊必須是不同的兩支球隊')
  }
  if ('game_no' in patch) {
    if (!Number.isInteger(Number(patch.game_no)) || Number(patch.game_no) < 1) throw new ApiError(400, '場次編號必須是正整數')
    patch.game_no = Number(patch.game_no)
  }

  // 改期：先確認能新增補賽，再把原賽事標成延賽
  let makeup = null
  let makeupTable = null
  if (reschedule) {
    if (!DATE_RE.test(reschedule.date || '') || !TIME_RE.test(reschedule.time || '')) throw new ApiError(400, '補賽的日期與時間格式不正確')
    makeupTable = tableForDate(reschedule.date)
    const merged = { ...row, ...patch }
    const sibs = (await siblingsOf(makeupTable, merged)).filter((s) => s.uuid !== uuid && !s.is_postponed)
    if (sibs.length > 0) throw new ApiError(409, `這場已經有補賽（${sibs[0].date}），請先編輯或刪除它，再新增新的補賽`)
    const payload = {
      game_no: merged.game_no,
      home: merged.home,
      away: merged.away,
      stadium: reschedule.stadium || merged.stadium || null,
      date: reschedule.date,
      time: toUtc(reschedule.date, reschedule.time),
      is_postponed: false,
      major_game: merged.major_game !== false,
      stage: merged.stage || 'regular_season',
      original_schedule_uuid: uuid,
      remark: '補賽',
    }
    patch.is_postponed = true
    const { data: inserted, error: insErr } = await repo.insertScheduleGame(makeupTable, payload)
    if (insErr) throw dbFail(insErr, undefined, '補賽新增失敗，原賽事沒有變動：')
    makeup = inserted
  }

  let updated = row
  if (Object.keys(patch).length > 0) {
    const { data, error } = await repo.updateScheduleGame(table, uuid, patch)
    if (error) {
      if (makeup) await repo.deleteScheduleGame(makeupTable, makeup.uuid) // 原賽事沒改成，補賽也拿掉
      throw dbFail(error, undefined, '更新失敗：')
    }
    updated = data
  }

  // 取消延賽時，若還留著補賽，提醒使用者處理
  let warning
  if (row.is_postponed && patch.is_postponed === false) {
    const sibs = (await siblingsOf(table, updated)).filter((s) => s.uuid !== uuid && !s.is_postponed)
    if (sibs.length > 0) warning = `已取消延賽，但還有補賽場次（${sibs.map((s) => s.date).join('、')}），請確認是否要刪除`
  }
  return { data: updated, newGame: makeup, warning }
}

/** 刪除一場賽事（已有比分或已登錄數據的不能刪）。 */
export async function deleteScheduleGame(uuid) {
  if (!uuid) throw new ApiError(400, '缺少賽事 uuid')
  const found = await findGame(uuid)
  if (!found) throw new ApiError(404, '找不到這場賽事')
  const { table, row } = found
  // 已登錄過數據或已有比分的賽事不能刪（登錄狀態是從數據推算的；已有數據的比賽資料庫也不允許刪除）
  if (hasScore(row)) throw new ApiError(409, '這場賽事已經有比分，不能刪除')
  const { data: logs } = await repo.findEntryLog(uuid)
  if (logs && logs.length > 0) throw new ApiError(409, '這場賽事已經登錄過數據，不能刪除')
  const { error } = await repo.deleteScheduleGame(table, uuid)
  if (error) throw dbFail(error)
  return {}
}

// ── 批次修改／批次刪除：先全部檢查，沒問題才動資料；任何一場不合規就整批不動 ──
const BULK_MAX = 300

async function loadBulkGames(uuids) {
  const table = CURRENT_TABLE
  const { data, error } = await repo.listScheduleGamesByUuid(table, uuids)
  if (error) {
    console.error('[CPBL Schedule Bulk API] error:', error)
    throw new ApiError(500, '伺服器發生錯誤')
  }
  const found = new Map()
  ;(data || []).forEach((row) => found.set(row.uuid, { table, row }))
  return found
}

// 有登錄紀錄的賽事：不能改對戰、不能刪（登錄紀錄會連動刪除）
async function loggedUuids(found) {
  const all = [...found.values()].map((f) => f.row.uuid)
  if (all.length === 0) return new Set()
  const { data } = await repo.listEntryLogGameUuids(all)
  return new Set((data || []).map((r) => r.game_uuid))
}

/**
 * body：{ action: 'update', uuids, updates: { away, home, swap, time, stadium, clear_stadium } } 或 { action: 'delete', uuids }。
 * 回傳 { count }（沒有要變更時另帶 message）。不能處理的場次丟 409，extra 帶 { blocked }；改到一半失敗帶 { applied }。
 */
export async function bulkSchedule(body) {
  const { action, uuids, updates = {} } = body
  if (!['update', 'delete'].includes(action)) throw new ApiError(400, '不支援的動作')
  if (!Array.isArray(uuids) || uuids.length === 0) throw new ApiError(400, '沒有選取任何賽事')
  const ids = [...new Set(uuids.map(String))]
  if (ids.length > BULK_MAX) throw new ApiError(400, `一次最多處理 ${BULK_MAX} 場`)

  const found = await loadBulkGames(ids)
  const missing = ids.filter((id) => !found.has(id))
  if (missing.length > 0) throw new ApiError(404, `有 ${missing.length} 場賽事找不到（可能已被刪除），請重新整理後再選`)
  const logged = await loggedUuids(found)

  if (action === 'delete') {
    const blocked = []
    for (const { row } of found.values()) {
      if (hasScore(row)) blocked.push(`${gameLabel(row)}：已經有比分`)
      else if (logged.has(row.uuid)) blocked.push(`${gameLabel(row)}：已經登錄過數據`)
    }
    if (blocked.length > 0) throw new ApiError(409, `有 ${blocked.length} 場不能刪除，整批都沒有刪除。請取消選取這些賽事再試一次`, { blocked })
    const byTable = { [CURRENT_TABLE]: [] }
    for (const { table, row } of found.values()) byTable[table].push(row.uuid)
    for (const [table, list] of Object.entries(byTable)) {
      if (list.length === 0) continue
      const { error } = await repo.deleteScheduleGames(table, list)
      if (error) throw dbFail(error, undefined, '刪除失敗：')
    }
    return { count: ids.length }
  }

  const { away, home, swap, time, stadium, clear_stadium: clearStadium } = updates
  if (swap && (away || home)) throw new ApiError(400, '「主客互換」不能和指定客隊、主隊同時使用')
  if (away && !CPBL_TEAMS.includes(away)) throw new ApiError(400, '客隊不正確')
  if (home && !CPBL_TEAMS.includes(home)) throw new ApiError(400, '主隊不正確')
  if (time && !TIME_RE.test(time)) throw new ApiError(400, '開賽時間格式不正確')
  if (stadium && clearStadium) throw new ApiError(400, '不能同時填球場又清空球場')
  if (!away && !home && !swap && !time && !stadium && !clearStadium) throw new ApiError(400, '沒有要修改的內容')

  const plan = []
  const errors = []
  for (const { table, row } of found.values()) {
    const newAway = swap ? row.home : (away || row.away)
    const newHome = swap ? row.away : (home || row.home)
    const patch = {}
    const matchupChanged = newAway !== row.away || newHome !== row.home
    if (matchupChanged) {
      if (newAway === newHome) { errors.push(`${gameLabel(row)}：改完主隊與客隊會是同一隊`); continue }
      if (hasScore(row)) { errors.push(`${gameLabel(row)}：已經有比分，不能改對戰`); continue }
      if (logged.has(row.uuid)) { errors.push(`${gameLabel(row)}：已經登錄過數據，不能改對戰`); continue }
      patch.away = newAway
      patch.home = newHome
    }
    if (time) {
      const iso = toUtc(row.date, time)
      if (iso !== new Date(row.time).toISOString()) patch.time = iso
    }
    if (clearStadium && row.stadium) patch.stadium = null
    if (stadium && stadium !== row.stadium) patch.stadium = stadium
    if (Object.keys(patch).length > 0) plan.push({ table, row, patch, newAway, newHome, matchupChanged })
  }
  if (errors.length > 0) throw new ApiError(409, `有 ${errors.length} 場不能修改，整批都沒有變動。請取消選取這些賽事再試一次`, { blocked: errors })
  if (plan.length === 0) return { count: 0, message: '選取的賽事本來就是這些內容，沒有需要變更的' }

  // 改對戰後不能和既有賽事（或這批裡的其他場）撞到「同日同場次同隊伍」
  const keyOf = (g, a, h) => [g.date, g.game_no, h, a, g.major_game !== false, g.stage === 'spring_training'].join('|')
  const changed = plan.filter((p) => p.matchupChanged)
  if (changed.length > 0) {
    const finalKeys = new Map()
    for (const { row, newAway, newHome } of changed) {
      const k = keyOf(row, newAway, newHome)
      if (finalKeys.has(k)) errors.push(`${gameLabel(row)}：和這批裡另一場改完後會重複`)
      finalKeys.set(k, row.uuid)
    }
    const batch = new Set(ids)
    for (const table of [CURRENT_TABLE]) {
      const dates = [...new Set(changed.filter((p) => p.table === table).map((p) => p.row.date))]
      if (dates.length === 0) continue
      const { data: existing } = await repo.listScheduleKeysOnDates(table, dates, 'uuid, date, game_no, home, away, major_game, stage, is_postponed')
      for (const e of existing || []) {
        if (e.is_postponed || batch.has(e.uuid)) continue
        const owner = finalKeys.get(keyOf(e, e.away, e.home))
        if (owner) errors.push(`${gameLabel(found.get(owner).row)}：改完會和既有的賽事重複（${e.date} #${e.game_no}）`)
      }
    }
    if (errors.length > 0) throw new ApiError(409, `有 ${errors.length} 場改完會重複，整批都沒有變動`, { blocked: errors })
  }

  let done = 0
  for (const { table, row, patch } of plan) {
    const { error } = await repo.updateScheduleGameNoReturn(table, row.uuid, patch)
    if (error) throw new ApiError(500, `修改到一半失敗（已改 ${done} 場，停在 ${gameLabel(row)}）：${friendlyError(error, undefined, true)}`, { applied: done })
    done++
  }
  return { count: done }
}

/** 只改比分：body { uuid, away_team_score?, home_team_score? } → { data: 更新後的那場 }。 */
export async function updateScheduleScore(body) {
  const { uuid, away_team_score, home_team_score } = body
  if (!uuid) throw new ApiError(400, '缺少 uuid')
  const updates = {}
  if (away_team_score !== undefined) updates.away_team_score = away_team_score
  if (home_team_score !== undefined) updates.home_team_score = home_team_score
  if (Object.keys(updates).length === 0) throw new ApiError(400, '沒有提供比分')
  const { data, error } = await repo.updateScheduleScore(uuid, updates)
  if (error) {
    console.error('[CPBL Schedule Score API] Update Error:', error)
    throw dbFail(error)
  }
  if (!data || data.length === 0) throw new ApiError(404, '找不到這場比賽')
  return { data: data[0] }
}

// ════════════════════════════════════════════════════════════════════
// 升降登錄（/api/admin/cpbl-transactions、/auto）
// ════════════════════════════════════════════════════════════════════

/** 某天的升降登錄，附球員姓名、球隊與目前狀態 → { date, count, records }。 */
export async function listRealTransactions(date) {
  if (!date) throw new ApiError(400, '缺少必要欄位 (date)')
  const { data: rows, error } = await repo.listRealTransactionsOn(date)
  if (error) throw dbFail(error)
  const records = rows || []
  const playerIds = [...new Set(records.map((r) => r.player_id).filter(Boolean))]
  let playerMap = {}
  let statusMap = {}
  if (playerIds.length > 0) {
    const [{ data: players, error: playerError }, { data: statuses, error: statusError }] = await Promise.all([
      repo.listPlayerNameTeam(playerIds),
      repo.listRealPlayerStatus(playerIds),
    ])
    if (playerError) throw dbFail(playerError)
    if (statusError) throw dbFail(statusError)
    playerMap = Object.fromEntries((players || []).map((p) => [p.player_id, p]))
    statusMap = Object.fromEntries((statuses || []).map((s) => [s.player_id, s]))
  }
  const enriched = records.map((r) => ({
    ...r,
    player_name: playerMap[r.player_id]?.name || null,
    player_team: playerMap[r.player_id]?.team || null,
    current_status: statusMap[r.player_id]?.status || null,
    status_updated_at: statusMap[r.player_id]?.updated_at || null,
  }))
  return { date, count: enriched.length, records: enriched }
}

/** 解析貼上的升降登錄文字（tab 分隔，日期欄可合併）。回傳 { parsed, warnings, dates }。 */
async function parseTransactionText(text, fallbackDate) {
  const lines = text.split('\n').filter((line) => line.trim()) // 保留 tab 結構，只過濾純空行
  let lastDate = fallbackDate || null
  const parsed = []
  const warnings = []
  const uniqueDates = new Set()

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]
    const rawParts = rawLine.split('\t') // 保留空欄位以偵測日期合併
    let dateStr, name, team, action

    if (rawParts.length >= 4) {
      // 4 欄：可能有日期，也可能日期為空（合併儲存格）
      const possibleDate = rawParts[0].trim()
      if (possibleDate && /\d{4}[/-]\d{1,2}[/-]\d{1,2}/.test(possibleDate)) lastDate = parseDate(possibleDate)
      dateStr = lastDate
      name = rawParts[1].trim()
      team = rawParts[2].trim()
      action = rawParts[3].trim()
    } else if (rawParts.length === 3) {
      // 3 欄：name, team, action（無日期欄）
      dateStr = lastDate
      name = rawParts[0].trim()
      team = rawParts[1].trim()
      action = rawParts[2].trim()
    } else {
      // 用空白分隔
      const spaceParts = rawLine.trim().split(/\s+/)
      if (spaceParts.length >= 3) {
        if (/\d{4}[/-]\d{1,2}[/-]\d{1,2}/.test(spaceParts[0])) {
          lastDate = parseDate(spaceParts[0])
          name = spaceParts[1]
          team = spaceParts[2]
          action = spaceParts[3] || ''
        } else {
          name = spaceParts[0]
          team = spaceParts[1]
          action = spaceParts[2]
        }
        dateStr = lastDate
      } else {
        warnings.push(`第 ${i + 1} 行格式不正確：${rawLine.trim()}`)
        continue
      }
    }

    if (!dateStr) {
      warnings.push(`第 ${i + 1} 行缺少日期且無法繼承：${rawLine.trim()}`)
      continue
    }
    name = (name || '').replace(/[#◎*]/g, '') // 清除名字中的特殊符號
    if (!name) {
      warnings.push(`第 ${i + 1} 行缺少球員名稱`)
      continue
    }
    team = normalizeTeam(team)
    const transactionType = mapAction(action)
    if (!transactionType) {
      warnings.push(`第 ${i + 1} 行異動類型無法辨識「${action}」：${rawLine.trim()}`)
      continue
    }

    // 查詢 player_id：先用 name + team，找不到再只用 name
    let playerId = null
    const { data: players, error: lookupError } = await repo.findPlayerIdByNameTeam(name, team)
    if (lookupError) {
      warnings.push(`第 ${i + 1} 行查詢球員失敗「${name}」：${friendlyError(lookupError, undefined, true)}`)
      continue
    }
    if (players && players.length > 0) {
      playerId = players[0].player_id
    } else {
      const { data: fallbackPlayers } = await repo.findPlayerIdByName(name)
      if (fallbackPlayers && fallbackPlayers.length > 0) {
        playerId = fallbackPlayers[0].player_id
        warnings.push(`第 ${i + 1} 行「${name}」在「${team}」找不到，已改用不限球隊的結果`)
      } else {
        warnings.push(`第 ${i + 1} 行找不到球員「${name}」`)
        continue
      }
    }

    uniqueDates.add(dateStr)
    parsed.push({ player_id: playerId, transaction_date: dateStr, transaction_type: transactionType, notes: '', _name: name, _action: action })
  }
  return { parsed, warnings, dates: [...uniqueDates] }
}

/**
 * 貼上升降登錄：body { text, date?（沒有日期欄時用）, batchMode? }。
 * 刪除當天舊資料＋寫入新資料在資料庫同一個交易內完成（#217）；batchMode 只新增、不刪舊資料。
 * 回傳 { inserted, skipped, dates, warnings, batchMode }；沒有有效資料丟 400（extra 帶 warnings）。
 */
export async function importRealTransactions(body) {
  const { text, date: fallbackDate, batchMode = false } = body
  if (!text) throw new ApiError(400, '缺少必要欄位 (text)')
  const { parsed, warnings, dates } = await parseTransactionText(text, fallbackDate)
  if (parsed.length === 0) throw new ApiError(400, '沒有有效資料可新增', { warnings })

  // 球員的一軍／二軍狀態由觸發器 trg_sync_cpbl_status 依剩下的紀錄重算
  const rows = parsed.map(({ _name, _action, ...rest }) => ({ ...rest, label: `${_name} - ${_action}` }))
  const { data: res, error: rpcError } = await repo.replaceRealTransactions(dates, rows, !batchMode)
  if (rpcError) {
    console.error('❌ 寫入升降登錄錯誤:', rpcError)
    throw dbFail(rpcError)
  }
  if (res && res.ok === false) throw new ApiError(res.status || 500, res.error || '寫入失敗')
  return { inserted: res?.inserted ?? rows.length, skipped: res?.skipped ?? 0, dates, warnings, batchMode }
}

/** 升降登錄自動抓取的狀態（開關、窗口、上次抓取、最近結果、Scrape.do 額度）。 */
export const getTransAutoStatus = () => buildTransStatus(repo.engineDb())

/**
 * 升降登錄自動抓取的操作：
 *   { enabled: true|false }          → { enabled }
 *   { action: 'run', apply? }        → { run: 這一輪的結果 }（手動，不看開關與時間窗口；apply=true 才寫入）
 */
export async function transAutoAction(body) {
  if (typeof body.enabled === 'boolean') {
    await setTransAutoEnabled(repo.engineDb(), body.enabled)
    return { enabled: body.enabled }
  }
  if (body.action === 'run') return { run: await runTransTick(repo.engineDb(), { trigger: 'manual', force: true, apply: body.apply === true }) }
  throw new ApiError(400, '不支援的動作')
}

// ════════════════════════════════════════════════════════════════════
// 球員管理（/api/admin/players）與轉隊（/api/admin/players/transfer）
// ════════════════════════════════════════════════════════════════════

/** 後台球員清單 → { players }（尚未生效的轉隊附在 pending_transfers）。q：網址參數（有 get()）。 */
export async function listAdminPlayers(q) {
  const { data, error } = await repo.listPlayers({
    search: sanitizeSearch(q.get('search')?.trim()),
    team: q.get('team'),
    type: q.get('type'), // batter_or_pitcher
    identity: q.get('identity'),
    available: q.get('available'),
    sortBy: q.get('sortBy') || 'add_date',
  })
  if (error) throw dbFail(error)

  // 尚未生效的轉隊（生效日在今天之後）：列表上顯示「→ 新球隊（幾月幾日起）」
  const pending = {}
  try {
    const { data: future } = await repo.listFutureTransfers(getTaiwanDateString(new Date()))
    for (const r of future || []) (pending[r.player_id] ||= []).push({ team: r.team, start_date: r.start_date })
  } catch { /* 還沒建轉隊紀錄表就略過 */ }
  return { players: (data || []).map((p) => (pending[p.player_id] ? { ...p, pending_transfers: pending[p.player_id] } : p)) }
}

// 新球員在已開打（不是選秀前／選秀中）的聯盟自動進 Waiver；失敗只記 log，不影響新增球員
async function addNewPlayerToWaivers(playerId) {
  try {
    const { data: activeLeagues } = await repo.listActiveLeagueStatuses()
    if (!activeLeagues || activeLeagues.length === 0) return
    const { data: leagueSettings } = await repo.listWaiverUnfreeze(activeLeagues.map((l) => l.league_id))
    const settingsMap = {}
    ;(leagueSettings || []).forEach((ls) => { settingsMap[ls.league_id] = ls.waiver_players_unfreeze_time })
    const nowTaiwan = getTaiwanDateString(new Date())
    const ownershipRecords = activeLeagues.filter((league) => parseWaiverDays(settingsMap[league.league_id]) > 0).map((league) => ({
      league_id: league.league_id,
      player_id: playerId,
      status: 'Waiver',
      manager_id: null,
      off_waiver: addTaiwanDays(nowTaiwan, parseWaiverDays(settingsMap[league.league_id]) + 1), // 要過完整的天數
    }))
    if (ownershipRecords.length > 0) {
      const { error: ownershipError } = await repo.upsertWaiverOwnership(ownershipRecords)
      if (ownershipError) console.error('Failed to create waiver ownership records:', ownershipError)
    }
  } catch (waiverErr) {
    console.error('Error creating waiver records:', waiverErr)
  }
}

/** 新增球員 → { player }。 */
export async function createAdminPlayer(body) {
  const { name, team, original_name, english_last_name, batter_or_pitcher, identity } = body
  if (!name || !batter_or_pitcher) throw new ApiError(400, '請提供球員姓名與類型')
  // 英文姓：有填才驗證、才寫入（沒填就不帶這個欄位）
  const englishLastName = cleanEnglishLastName(english_last_name)
  const englishError = englishLastNameError(englishLastName)
  if (englishError) throw new ApiError(400, englishError)
  const { data, error } = await repo.insertPlayer({
    name,
    team: team || null,
    original_name: cleanOriginalName(name, original_name),
    ...(englishLastName ? { english_last_name: englishLastName } : {}),
    batter_or_pitcher,
    identity: identity || 'local',
    add_date: new Date().toISOString().split('T')[0],
    available: true,
  })
  if (error) throw dbFail(error)
  const newPlayer = data[0]
  await addNewPlayerToWaivers(newPlayer.player_id)
  return { player: newPlayer }
}

/** 修改球員（球隊不能直接改，要走轉隊）→ { player }。 */
export async function updateAdminPlayer(body) {
  const { player_id, name, team, original_name, english_last_name, batter_or_pitcher, identity, available } = body
  if (!player_id) throw new ApiError(400, '缺少球員編號')
  const updateData = {}
  if (name !== undefined || original_name !== undefined) {
    const { data: current } = await repo.findPlayer(player_id, 'name, original_name')
    if (!current) throw new ApiError(404, '找不到這位球員')
    Object.assign(updateData, resolvePlayerNames(current, { name, original_name }))
  }
  if (english_last_name !== undefined) {
    const englishLastName = cleanEnglishLastName(english_last_name)
    const englishError = englishLastNameError(englishLastName)
    if (englishError) throw new ApiError(400, englishError)
    updateData.english_last_name = englishLastName
  }
  // 球隊不能直接改：改初始球隊（更正登錄錯誤）或轉隊（有生效日）都要走 /api/admin/players/transfer，
  // 這樣整個系統才知道是從哪一天起換球隊。帶來的球隊和目前一樣就當作沒改。
  if (team !== undefined) {
    const { data: cur } = await repo.findPlayer(player_id, 'team')
    if (!cur) throw new ApiError(404, '找不到這位球員')
    if ((team || null) !== (cur.team || null)) {
      throw new ApiError(400, '球隊不能直接修改：請選「更改初始球隊」（更正一開始登錄錯的球隊），或「轉隊」（指定生效日）', { code: 'TEAM_CHANGE_NOT_ALLOWED' })
    }
  }
  if (batter_or_pitcher !== undefined) updateData.batter_or_pitcher = batter_or_pitcher
  if (identity !== undefined) updateData.identity = identity
  if (available !== undefined) updateData.available = available

  if (Object.keys(updateData).length === 0) {
    const { data: same } = await repo.findPlayer(player_id)
    return { player: same }
  }
  const { data, error } = await repo.updatePlayer(player_id, updateData)
  if (error) throw dbFail(error)
  return { player: data[0] }
}

const missingFn = (error) => error?.code === 'PGRST202' || error?.code === '42883' || /could not find the function/i.test(error?.message || '')
const NEED_DELETE_SQL = '資料庫還沒有「連帶刪除球員」的函式，請先執行 supabase/migrations/20261127_delete_player_cascade.sql'

/** 刪除這位球員會牽連哪些資料（各表幾筆），不刪任何東西 → { impact }。 */
export async function previewPlayerDelete(playerId) {
  if (!playerId) throw new ApiError(400, '缺少球員編號')
  const { data, error } = await repo.playerDeleteImpact(playerId)
  if (error) throw new ApiError(500, missingFn(error) ? NEED_DELETE_SQL : friendlyError(error, undefined, true))
  return { impact: data || [] }
}

/** 連同其他表的資料（數據、選秀、聯盟持有、交易…）在同一個交易裡刪除球員 → { deleted }。 */
export async function deleteAdminPlayer(playerId) {
  if (!playerId) throw new ApiError(400, '缺少球員編號')
  const { data, error } = await repo.deletePlayerCascade(playerId)
  if (error) {
    if (missingFn(error)) throw new ApiError(500, NEED_DELETE_SQL)
    if (error.code === 'P0002') throw new ApiError(404, '找不到這位球員（可能已經被刪除）')
    throw dbFail(error)
  }
  return { deleted: data || {} }
}

// ── 轉隊（可指定生效日：過去、今天、未來都可以）──
// 生效日 ≤ 今天：player_list.team 馬上換；生效日在未來：到了那天才換（資料庫排程／讀取前自動補）。
const TRANSFER_TEAMS = ['統一獅', '富邦悍將', '樂天桃猿', '中信兄弟', '味全龍', '台鋼雄鷹']
const MAX_AHEAD_DAYS = 400
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime()) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s

// 轉隊函式的錯誤 → ApiError（找不到球員 404、還沒建函式 500、資料庫自己丟的中文錯誤 400 直接給管理員看）
function transferError(error) {
  if (/Could not find the function .*release_player|function .*release_player.* does not exist/i.test(error?.message || '')) return new ApiError(500, '資料庫還沒有「設為自由球員」功能，請先執行 supabase/migrations/20270102_player_release.sql')
  const msg = error?.message || '轉隊失敗'
  if (error?.code === 'P0002' || /player not found/.test(msg)) return new ApiError(404, '找不到這位球員')
  if (/function .* does not exist|Could not find the function/i.test(msg)) return new ApiError(500, '資料庫還沒有轉隊功能，請先執行 supabase/migrations/20261128_player_transfer_scheduling.sql')
  return new ApiError(400, friendlyError(error, '轉隊失敗', true))
}

/** 這位球員的轉隊紀錄（由舊到新）→ { today, history, can_cancel, released, release_scheduled, latest_start }。 */
export async function getPlayerTransfers(playerId) {
  if (!playerId) throw new ApiError(400, '缺少 player_id')
  const { data, error } = await repo.listPlayerTeamHistory(playerId)
  if (error) throw dbFail(error)
  const today = getTaiwanDateString(new Date())
  const rows = data || []
  const latest = rows.length ? rows[rows.length - 1] : null
  return {
    today,
    history: rows.map((r) => ({ ...r, status: r.start_date > today ? 'scheduled' : (!r.end_date || r.end_date >= today) ? 'current' : 'past' })),
    can_cancel: rows.length >= 2 || (rows.length === 1 && !!rows[0].end_date), // 最近一次是「釋出」也可以撤銷
    released: !!latest && !!latest.end_date && latest.end_date < today, // 目前是自由球員
    release_scheduled: !!latest && !!latest.end_date && latest.end_date >= today ? latest.end_date : null,
    latest_start: latest?.start_date || null,
  }
}

/**
 * 登錄轉隊：body { player_id, new_team, effective_date, note? }；
 * 設為自由球員：body { player_id, release: true, note? }（固定即日起）。→ { effective_date, immediate }
 */
export async function transferPlayer(body) {
  const { player_id: playerId, new_team: newTeam, effective_date: effectiveIn, note, release } = body || {}
  const effective = release ? getTaiwanDateString(new Date()) : effectiveIn
  if (!playerId) throw new ApiError(400, '缺少 player_id')
  if (!release && !TRANSFER_TEAMS.includes(newTeam)) throw new ApiError(400, '請選擇新球隊')
  if (!isDate(effective)) throw new ApiError(400, '生效日格式不正確（YYYY-MM-DD）')
  const today = getTaiwanDateString(new Date())
  if (effective > addTaiwanDays(today, MAX_AHEAD_DAYS)) throw new ApiError(400, `生效日不能超過今天之後 ${MAX_AHEAD_DAYS} 天`)
  if (effective < '2000-01-02') throw new ApiError(400, '生效日太早')
  const cleanNote = String(note ?? '').trim().slice(0, 100) || null

  // 未來生效的轉隊需要 20261128 的新版函式（舊版會立刻換球隊）。還沒執行就先擋下，避免誤用。
  if (effective > today) {
    const { error: probe } = await repo.applyDuePlayerTransfers()
    if (probe) throw transferError(probe)
  }
  const { error } = release
    ? await repo.releasePlayer(playerId, effective, cleanNote)
    : await repo.recordPlayerTransfer(playerId, newTeam, effective, cleanNote)
  if (error) throw transferError(error)
  invalidateTeamHistory()
  return { effective_date: effective, immediate: effective <= today }
}

/** 更改「初始球隊」（一開始登錄錯球隊的更正，不留轉隊紀錄）：body { player_id, initial_team } → { team }。 */
export async function setInitialTeam(body) {
  const { player_id: playerId, initial_team: team } = body || {}
  if (!playerId) throw new ApiError(400, '缺少 player_id')
  if (!TRANSFER_TEAMS.includes(team)) throw new ApiError(400, '請選擇球隊')
  const { data, error } = await repo.setPlayerInitialTeam(playerId, team)
  if (error) throw transferError(error)
  invalidateTeamHistory()
  return { team: data }
}

/** 撤銷最近一次轉隊（還沒生效的、或打錯的）→ { team }。 */
export async function cancelPlayerTransfer(playerId) {
  if (!playerId) throw new ApiError(400, '缺少 player_id')
  const { data, error } = await repo.cancelPlayerTransfer(playerId)
  if (error) throw transferError(error)
  invalidateTeamHistory()
  return { team: data }
}

// ════════════════════════════════════════════════════════════════════
// 先發打序（/api/admin/starting-lineup）與先發投手（/api/admin/starting-pitcher）
// ════════════════════════════════════════════════════════════════════
const parseGameNo = (v) => (v === undefined || v === null || v === '' ? null : Number(v))

/** 某天的先發打序（gameNo 有值時只回那一場，雙重賽分開）→ { data, games }。 */
export async function getStartingLineup(date, gameNoParam) {
  if (!date) throw new ApiError(400, '缺少日期')
  let { data, error } = await repo.listStartingLineup(date, 'id, date, team, batting_no, player_id, game_no, source, player:player_id(player_id, name, team)')
  if (isMissingColumn(error)) ({ data, error } = await repo.listStartingLineup(date, 'id, date, team, batting_no, player_id, player:player_id(player_id, name, team)')) // 20270101 還沒執行
  if (error) throw error
  const games = await majorGamesOn(repo.engineDb(), date)
  const gameNo = gameNoParam ? Number(gameNoParam) : null
  const rows = gameNo ? (data || []).filter((r) => rowBelongsTo(r, gameNo, games)) : (data || [])
  return { data: rows, games }
}

/**
 * 儲存一隊的先發打序（取代原本的）：body { date, team, game_no?, lineup: [{ batting_no, player_id }] } → { inserted }。
 * 有帶場次時只動這一場（雙重賽的另一場不受影響）；沒帶場次維持舊行為：整天這隊。
 */
export async function saveStartingLineup(body) {
  const { date, team, lineup } = body
  const gameNo = parseGameNo(body.game_no)
  if (gameNo !== null && !Number.isInteger(gameNo)) throw new ApiError(400, '場次格式不正確')
  if (!date || !team || !lineup || !Array.isArray(lineup)) throw new ApiError(400, '缺少日期、球隊或先發名單')
  // 沒有場次欄位的舊資料：這隊這天只有一場、或這是第一場時歸給這一場
  let includeLegacy = false
  if (gameNo !== null) includeLegacy = rowBelongsTo({ team, game_no: null }, gameNo, await majorGamesOn(repo.engineDb(), date))
  const validLineup = lineup.filter((l) => l.player_id)
  const { data: res, error: rpcError } = await repo.replaceStartingLineup({
    p_date: date, p_team: team, p_game_no: gameNo, p_include_legacy: includeLegacy,
    p_rows: validLineup.map((l) => ({ batting_no: l.batting_no, player_id: l.player_id })), p_source: 'manual',
  })
  if (rpcError) throw rpcError
  if (res && res.ok === false) throw new ApiError(res.status || 500, res.error || '先發打序寫入失敗')
  return { inserted: validLineup.length }
}

/** 刪除一隊某天（或某一場）的先發打序：body { date, team, game_no? }。 */
export async function deleteStartingLineup(body) {
  const { date, team } = body
  const gameNo = parseGameNo(body.game_no)
  if (!date || !team) throw new ApiError(400, '缺少日期或球隊')
  if (gameNo !== null && !Number.isInteger(gameNo)) throw new ApiError(400, '場次格式不正確')
  const games = gameNo !== null ? await majorGamesOn(repo.engineDb(), date) : []
  const sel = await repo.listTeamLineupRows(date, team, 'id, team, game_no')
  let existing = sel.data
  if (isMissingColumn(sel.error)) existing = (await repo.listTeamLineupRows(date, team, 'id, team')).data
  else if (sel.error) throw sel.error
  const mine = (existing || []).filter((r) => gameNo === null || rowBelongsTo(r, gameNo, games))
  if (mine.length > 0) {
    const { error } = await repo.deleteLineupRows(mine.map((r) => r.id))
    if (error) throw error
  }
  return {}
}

/** 某天的先發投手 → { data }。 */
export async function getStartingPitchers(date) {
  if (!date) throw new ApiError(400, '缺少日期')
  const { data, error } = await repo.listStartingPitchers(date)
  if (error) throw error
  return { data: data || [] }
}

/** 儲存某天的先發投手（取代原本的）：body { date, pitchers: [{ team, player_id }] } → { inserted }。 */
export async function saveStartingPitchers(body) {
  const { date, pitchers } = body
  if (!date || !pitchers || !Array.isArray(pitchers)) throw new ApiError(400, '缺少日期或投手資料')
  if (!isIsoDate(date)) throw new ApiError(400, '日期格式必須是 YYYY-MM-DD')
  const validPitchers = pitchers.filter((p) => p.player_id && p.team)
  const rows = validPitchers.map((p) => ({ team: p.team, player_id: p.player_id }))
  if (rows.length === 0) return { inserted: 0 }
  // #264：刪除與插入在同一個資料庫交易（replace_starting_pitchers，同一天同時只有一個寫入者）
  const { data: res, error: rpcError } = await repo.replaceStartingPitchers(date, rows)
  if (rpcError) throw rpcError
  if (!res?.ok) throw new ApiError(res?.status || 500, res?.error || '儲存失敗')
  return { inserted: res.inserted }
}

/** 刪除一隊某天的先發投手：body { date, team }。 */
export async function deleteStartingPitcher(body) {
  const { date, team } = body
  if (!date || !team) throw new ApiError(400, '缺少日期或球隊')
  const { error } = await repo.deleteStartingPitcher(date, team)
  if (error) throw error
  return {}
}

// ════════════════════════════════════════════════════════════════════
// 數據登錄（/api/admin/stats-entry/*、/api/admin/stats-entry-log、/api/admin/update-matchup-scores）
// ════════════════════════════════════════════════════════════════════

/** 某天各場比賽、各隊的登錄狀態（唯讀視圖 stats_entry_log）→ { data }。 */
export async function getStatsEntryLog(date) {
  if (!date) throw new ApiError(400, '請提供日期')
  const { data: games, error: gamesError } = await repo.listScheduleUuidsOn(date)
  if (gamesError) throw dbFail(gamesError)
  const gameUuids = games.map((g) => g.uuid)
  if (gameUuids.length === 0) return { data: [] }
  const { data, error } = await repo.listEntryLogs(gameUuids)
  if (error) throw dbFail(error)
  return { data }
}

const STAT_TABLES = {
  batting: { tables: ['batting_stats', 'batting_stats_2025'], dupMessage: '這場比賽這一隊的打擊數據已經登錄過了', log: 'batting records' },
  pitching: { tables: ['pitching_stats', 'pitching_stats_2025'], dupMessage: '這場比賽這一隊的投球數據已經登錄過了', log: 'records' },
}

// 預先解析好的數據（records 陣列）寫進打擊／投球表。回傳 { count }；不是 records 格式回 null（由呼叫端決定）。
async function insertStatRecords(kind, body) {
  if (!body.records || !Array.isArray(body.records)) return null
  const { tables, dupMessage, log } = STAT_TABLES[kind]
  const { records, table } = body
  const targetTable = table || tables[0]
  if (!tables.includes(targetTable)) throw new ApiError(400, '無效的資料表名稱') // 資料表名稱只能是白名單裡的
  // 這場比賽這一隊是否已經登錄過（登錄紀錄直接記在數據的 game_uuid／team 上；資料庫另有 (game_uuid, player_id) 唯一索引當最後防線）
  const tag = records.find((r) => r && r.game_uuid && r.team)
  if (tag && targetTable === tables[0]) {
    const { data: existed } = await repo.findTeamStatsRow(targetTable, tag.game_uuid, tag.team)
    if (existed && existed.length > 0) throw new ApiError(409, dupMessage)
  }
  console.log(`🟡 Inserting ${records.length} ${log} into ${targetTable}`)
  const { error } = await repo.insertStats(targetTable, records)
  if (error) {
    console.error('❌ Supabase insert 錯誤:', error)
    throw new ApiError(500, friendlyError(error))
  }
  return { count: records.length }
}

/** 登錄打擊數據：body { records, table? } → { count }。 */
export async function insertBattingStats(body) {
  const out = await insertStatRecords('batting', body)
  if (!out) throw new ApiError(400, '請求格式錯誤，請使用 records 陣列')
  return out
}

// 投球局數 "11/3" → 1.1、"2/3" → 0.2
function parseInnings(str) {
  if (str.includes('/')) {
    const [whole, fraction] = str.split('/').map(Number)
    if (!isNaN(whole) && !isNaN(fraction) && fraction === 3) {
      if (whole < 10) return whole === 1 ? 0.1 : whole === 2 ? 0.2 : 0
      const intPart = Math.floor(whole / 10)
      const outPart = whole % 10
      return intPart + (outPart === 1 ? 0.1 : outPart === 2 ? 0.2 : 0)
    }
    return 0
  }
  return parseFloat(str) || 0
}

function parsePitchingLine(line, index, date, isMajor) {
  const parts = line.trim().split(/\s+/)
  const sequence = parseInt(parts[0]) || 0
  const name = parts[1] || ''
  let record = null
  let statStart = 2
  // 第三欄是括號格式 → 有勝敗紀錄
  if (/^\(.*\)$/.test(parts[2])) {
    record = parts[2].replace(/[()]/g, '').split(',')[0]
    statStart = 3
  }
  const stats = parts.slice(statStart).map((p) => p.replace(/[（）]/g, ''))
  if (stats.length > 17) stats.length = 17
  while (stats.length < 17) stats.push('0')
  const toInt = (val) => parseInt(val) || 0
  const toFloat = (val) => parseFloat(val) || 0
  const parsed = {
    sequence, name, record,
    innings_pitched: parseInnings(stats[0]),
    batters_faced: toInt(stats[1]),
    pitches_thrown: toInt(stats[2]),
    strikes_thrown: toInt(stats[3]),
    hits_allowed: toInt(stats[4]),
    home_runs_allowed: toInt(stats[5]),
    walks: toInt(stats[6]),
    ibb: toInt(stats[7]),
    hbp: toInt(stats[8]),
    strikeouts: toInt(stats[9]),
    wild_pitches: toInt(stats[10]),
    balks: toInt(stats[11]),
    runs_allowed: toInt(stats[12]),
    earned_runs: toInt(stats[13]),
    errors: toInt(stats[14]),
    era: toFloat(stats[15]),
    whip: toFloat(stats[16]),
    game_date: date,
    is_major: isMajor,
  }
  console.log(`✅ 第 ${index + 1} 筆解析結果:`, parsed)
  return parsed
}

/** 登錄投球數據：body { records, table? } → { count }；舊格式 body { text, date, isMajor } → {}。 */
export async function insertPitchingStats(body) {
  const out = await insertStatRecords('pitching', body)
  if (out) return out
  const { text, date, isMajor } = body
  if (!text || !date || typeof isMajor !== 'boolean') throw new ApiError(400, '缺少必要欄位')
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line)
  console.log('🟡 接收到資料筆數:', lines.length)
  const records = lines.map((line, i) => parsePitchingLine(line, i, date, isMajor))
  const { error } = await repo.insertStats('pitching_stats', records)
  if (error) {
    console.error('❌ Supabase insert 錯誤:', error)
    throw new ApiError(500, friendlyError(error))
  }
  return {}
}

// 官網寫「統一7-ELEVEn獅」，賽程表／資料庫寫「統一獅」：比對前先統一成同一個名稱
const canonTeam = (n) => (String(n || '').includes('統一') ? '統一獅' : String(n || '').trim())

/**
 * 數據登錄「一鍵帶入官網數據」：body { game_uuid, refresh? }（game_uuid＝cpbl_schedule 那一場）。
 * 預設一律走 Scrape.do 向官網抓（每次扣 credits；未啟用回 503）；refresh === false 才允許直接用資料庫現有的。
 * 回傳 { source, fetch, finished, statusText, fetchedAt, awayScore, homeScore, teams: { away, home } }。
 */
export async function importCpblBox(body) {
  const { game_uuid: gameUuid, refresh = true } = body
  if (!gameUuid) throw new ApiError(400, '請先選擇比賽')
  const { data: game, error: gameErr } = await repo.findScheduleForImport(gameUuid)
  if (gameErr) throw gameErr
  if (!game) throw new ApiError(404, '賽程表找不到這場比賽')
  if (game.is_postponed) throw new ApiError(400, '這場是延賽，官網的數據在補賽那一場')

  const season = Number(String(game.date).slice(0, 4))
  const kindCode = kindCodeOf(game)
  const gameNo = Number(game.game_no)
  const readStored = async () => {
    const { data, error } = await repo.findStoredBoxData(season, kindCode, gameNo)
    if (error) throw error
    return data
  }

  let stored = await readStored()
  let source = 'db'
  let fetchMeta = null
  if (refresh !== false && !usingScrapeDo()) throw new ApiError(503, '尚未啟用 Scrape.do（需設定 CPBL_FETCH_VIA=scrapedo 與 SCRAPE_DO_TOKEN 並重啟伺服器）')
  if (!stored?.data || refresh !== false) {
    const { status, ...result } = await manualIngestGame({ season, kindCode, gameNo }, { usageSource: 'admin_cpbl_import' })
    if (result.outcome !== 'ok') {
      throw new ApiError(status || 502, friendlyError(result, '從官網取得數據失敗', true), { outcome: result.outcome, blockedUntil: result.blockedUntil || null })
    }
    fetchMeta = { via: result.via || null, elapsedMs: result.elapsedMs ?? null }
    stored = await readStored()
    source = 'fetched'
  }
  if (!stored?.data) throw new ApiError(404, '官網目前沒有這場比賽的數據')

  const box = stored.data
  const minor = kindCode === 'D'
  const away = buildTeamText(box, 'away', { minor })
  const home = buildTeamText(box, 'home', { minor })
  // 官網的客隊／主隊要和賽程表一致，不一致代表場次對錯了，不要帶入
  if (canonTeam(away.team) !== canonTeam(game.away) || canonTeam(home.team) !== canonTeam(game.home)) {
    throw new ApiError(409, `官網這場是 ${away.team} @ ${home.team}，和選的比賽（${game.away} @ ${game.home}）不一致，請確認場次`)
  }
  // 之後登錄、比對「是否已登錄」都用賽程表的隊名；貼上框文字開頭的隊名登錄頁也認得官網寫法
  away.team = game.away
  home.team = game.home
  return {
    source,
    fetch: fetchMeta,
    finished: !!stored.finished,
    statusText: box.statusText || null,
    fetchedAt: stored.fetched_at || null,
    awayScore: away.runs,
    homeScore: home.runs,
    teams: { away, home },
  }
}

/**
 * 某天某場（以日期＋兩隊＋一軍/二軍指定）已登錄的打擊／投球數據，依球員「比賽那天」所屬球隊分組。
 * q：{ date, away, home, is_major }（網址參數原始字串）→ { batting_by_team, pitching_by_team }。
 */
export async function getGameRegistered({ date, away, home, is_major: isMajorParam }) {
  if (!date || !away || !home || isMajorParam === null || isMajorParam === undefined) throw new ApiError(400, '缺少必要參數')
  const isMajor = isMajorParam === 'true'
  const teamSet = new Set([away, home])
  const [battingRes, pitchingRes] = await Promise.all([repo.listStatsOn('batting_stats', date, isMajor), repo.listStatsOn('pitching_stats', date, isMajor)])
  if (battingRes.error) throw dbFail(battingRes.error)
  if (pitchingRes.error) throw dbFail(pitchingRes.error)
  const battingRows = battingRes.data || []
  const pitchingRows = pitchingRes.data || []

  const playerIds = Array.from(new Set([...battingRows.map((r) => r.player_id).filter(Boolean), ...pitchingRows.map((r) => r.player_id).filter(Boolean)]))
  const teamByPlayerId = {}
  if (playerIds.length > 0) {
    const { data: players, error: playersError } = await repo.listPlayerTeams(playerIds)
    if (playersError) throw dbFail(playersError)
    // 球員「比賽那天」所屬的球隊（轉隊後，之前的比賽仍算原球隊）
    const history = await getTeamHistory()
    ;(players || []).forEach((p) => { teamByPlayerId[p.player_id] = teamOn(history, p.player_id, date, p.team) })
  }
  const toTeamKey = (row) => (teamSet.has(teamByPlayerId[row.player_id]) ? teamByPlayerId[row.player_id] : null)
  const group = (rows) => {
    const byTeam = { [away]: [], [home]: [] }
    rows.forEach((row) => { const team = toTeamKey(row); if (team) byTeam[team].push(row) })
    return byTeam
  }
  return { batting_by_team: group(battingRows), pitching_by_team: group(pitchingRows) }
}

/**
 * Scrape.do 本月剩餘額度（呼叫帳號資訊端點，不是抓取，不扣額度）。
 * → { configured: false } 或 { configured: true, active, remaining, max }；Scrape.do 失敗丟 502。
 */
export async function getScrapeCredits({ token = process.env.SCRAPE_DO_TOKEN, fetchImpl = fetch } = {}) {
  if (!token) return { configured: false }
  let j
  try {
    const res = await fetchImpl(`https://api.scrape.do/info?token=${encodeURIComponent(token)}`, { cache: 'no-store', signal: AbortSignal.timeout(10000) })
    if (!res.ok) throw new ApiError(502, `Scrape.do 回應 ${res.status}`)
    j = await res.json()
  } catch (err) {
    if (err instanceof ApiError) throw err
    throw new ApiError(502, friendlyError(err, undefined, true))
  }
  return { configured: true, active: j.IsActive !== false, remaining: j.RemainingMonthlyRequest ?? null, max: j.MaxMonthlyRequest ?? null }
}

/**
 * 對戰比分結算＋排名刷新（run_matchup_refresh）。資料庫還沒有這個函式時退回只結算對戰（update_matchup_scores）。
 * → { message, standings_refreshed, seconds, updated_at }。
 */
export async function refreshMatchupScores() {
  let { data, error } = await repo.runMatchupRefresh()
  let standingsRefreshed = true
  if (error && (error.code === 'PGRST202' || error.code === '42883' || /run_matchup_refresh/.test(error.message || ''))) {
    standingsRefreshed = false
    ;({ error } = await repo.runUpdateMatchupScores())
    data = null
  }
  if (error) {
    console.error('[Update Matchup Scores API] RPC Error:', error)
    throw dbFail(error)
  }
  // run_matchup_refresh 每一步各自獨立：有一步失敗仍會回傳 ok:false 與錯誤內容
  if (data && data.ok === false) {
    console.error('[Update Matchup Scores API] 部分步驟失敗：', data.errors)
    throw new ApiError(500, `部分步驟失敗：${Object.keys(data.errors || {}).join('、')}`)
  }
  return {
    message: standingsRefreshed ? '對戰比分與排名已更新' : '對戰比分已更新',
    standings_refreshed: standingsRefreshed,
    seconds: data?.seconds ?? null,
    updated_at: new Date().toISOString(),
  }
}
