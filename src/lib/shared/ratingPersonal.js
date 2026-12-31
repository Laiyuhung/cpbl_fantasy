import { RATING_DEFAULTS } from './rating.js'

// 個人積分頁的純函式（issue #484 PR 8）：把「自己的」manager_rating_history 整理成積分曲線與每日變動。
// 不碰資料庫、不讀時間。history 的列一律是同一位玩家的，欄位是資料庫的 snake_case。
//
// 歷史列的意義（見 ratingReplay.js）：同一個結算日的所有列，rating_before 都是「該日開始前」的分數（已含季末拉回），
// 每列的 delta 是那場對戰的變動，錨點拉回量只記在當天第一列，所以一天的總變動＝Σ(delta + anchor_pull)，
// 當天結束的分數＝當天開始前的分數＋總變動。

export const RECENT_DAYS = 10 // 「最近變動」列出最近幾個結算日
export const CURVE_MAX_POINTS = 60 // 曲線最多幾個點（超過時保留最近的）

const START = RATING_DEFAULTS.startRating
const dateOf = (v) => String(v).slice(0, 10)
const num = (v) => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const round2 = (n) => Math.round(n * 100) / 100
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/** 依結算日與 id 由舊到新排序（不改動傳入的陣列） */
export function sortHistory(rows) {
  return [...(rows || [])].sort((x, y) => compare(dateOf(x.batch_date), dateOf(y.batch_date)) || num(x.id) - num(y.id))
}

/** 按結算日分組（由舊到新）：[{ date, rows }] */
export function groupByDay(rows) {
  const days = []
  for (const r of sortHistory(rows)) {
    const date = dateOf(r.batch_date)
    const last = days[days.length - 1]
    if (last && last.date === date) last.rows.push(r)
    else days.push({ date, rows: [r] })
  }
  return days
}

/** 一個結算日的總變動：Σ(對戰 delta ＋ 錨點拉回) */
export const dayChange = (rows) => round2(rows.reduce((sum, r) => sum + num(r.delta) + num(r.anchor_pull), 0))

/**
 * 積分曲線：每個結算日一點，{ date, rating, change, games }。
 * rating＝當天結束的分數（當天開始前的分數＋當天總變動）；games＝累計已結算場數。
 * 第一個結算日前的起點（500 分或季末拉回後的分數）不當作一個點，由前端畫在曲線最左邊用 start 表示。
 * 回傳 { start, points }：start＝第一個結算日開始前的分數（沒有歷史時是 500）；points 超過 CURVE_MAX_POINTS 只留最近的。
 */
export function buildCurve(rows, { maxPoints = CURVE_MAX_POINTS } = {}) {
  const days = groupByDay(rows)
  if (days.length === 0) return { start: START, points: [] }
  const points = days.map((d) => {
    const before = num(d.rows[0].rating_before)
    const change = dayChange(d.rows)
    // 同一天的列 games_before 都是「當天開始前」的場數，所以當天結束＝開始前＋當天對戰數
    return { date: d.date, rating: round2(before + change), change, games: num(d.rows[0].games_before) + d.rows.length }
  })
  return { start: round2(num(days[0].rows[0].rating_before)), points: points.slice(-maxPoints) }
}

/**
 * 最近變動：最近 limit 個結算日，新的在前。
 *   leagueNames：Map（league_id → 聯盟名稱）
 *   nicknames：Map（`${league_id}|${manager_id}` → 聯盟內暱稱）。只用聯盟內暱稱，不用帳號名稱與 email
 * 每天 { date, change, pull, games: [{ matchupId, leagueId, leagueName, opponent, weekNumber, result, playoff, delta }] }。
 * pull＝當天的錨點拉回量（沒有拉回時是 0）。
 */
export function buildRecent(rows, { leagueNames = new Map(), nicknames = new Map(), limit = RECENT_DAYS } = {}) {
  return groupByDay(rows)
    .slice(-limit)
    .reverse()
    .map((d) => ({
      date: d.date,
      change: dayChange(d.rows),
      pull: round2(d.rows.reduce((sum, r) => sum + num(r.anchor_pull), 0)),
      games: d.rows.map((r) => ({
        matchupId: r.matchup_id,
        leagueId: r.league_id,
        leagueName: leagueNames.get(r.league_id) || '聯盟',
        opponent: nicknames.get(`${r.league_id}|${r.opponent_id}`) || '對手',
        weekNumber: r.week_number,
        result: r.result === 'win' || r.result === 'loss' || r.result === 'tie' ? r.result : 'tie',
        playoff: Boolean(r.playoff),
        delta: round2(num(r.delta)),
      })),
    }))
}

/** 最近 limit 個結算日用到的聯盟 id 與對手 id（service 只查這些的名稱） */
export function recentRefs(rows, limit = RECENT_DAYS) {
  const days = groupByDay(rows).slice(-limit)
  const leagueIds = new Set()
  const opponentIds = new Set()
  for (const d of days) for (const r of d.rows) { leagueIds.add(r.league_id); opponentIds.add(r.opponent_id) }
  return { leagueIds: [...leagueIds], opponentIds: [...opponentIds] }
}
