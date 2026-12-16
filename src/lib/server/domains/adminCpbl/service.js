import 'server-only'
import { ApiError } from '@/lib/shared/apiError'
import { SIM_REMARK } from '@/lib/shared/cpblScheduleTables'
import { viewerSeesTestData } from '@/lib/server/testData'
import * as repo from './repo.js'
import { decorateGames, storedMap, summarizeIngest } from './cpblBoxGames.js'
import { manualIngest, ingestToday, ingestBackfill } from './cpblIngest.js'
import { buildStatus, validateConfig, runLiveTick, loadConfig, planNow } from './cpblLiveSync.js'
import { runTransTick } from './cpblTransSync.js'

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
