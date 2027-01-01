import { RATING_DEFAULTS, TIERS, tierOf } from './rating.js'
import { finiteRating, rankWithTies } from './ratingBoard.js'

// 全站積分排行的純函式（issue #484 PR 7）：把「manager_ratings 的列」「選擇隱藏的玩家」合成全站名次。
// 不碰資料庫、不讀時間。規則（維護者 2026-12-31 決定）：
//   · 只有完成 leaderboardMinGames 場（預設 1）已結算對戰的玩家上榜；還沒有結算的人看得到自己的分數與等級（起始分），但不在榜上（維護者 2027-01-01 決定：不再有定位期）。
//   · 同分並列（標準競賽排名：1、2、2、4），以四捨五入到小數 2 位的分數判斷同分；等級用「原始積分」判定（與聯盟內排行一致）。
//   · 名次與「前 N%」以所有上榜玩家（含選擇隱藏的人）計算；隱藏的人不出現在榜單列表，但自己看得到自己的名次與前 N%。
//     所以榜單的名次可能跳號（隱藏者占掉的名次不會補上）——這是刻意的：隱藏只是「不公開顯示」，不改變任何人的實際名次。

export const LEADERBOARD_MIN_GAMES = RATING_DEFAULTS.leaderboardMinGames
export const LEADERBOARD_PAGE_SIZE_DEFAULT = 50
export const LEADERBOARD_PAGE_SIZE_MAX = 100
/** 可以篩選的等級（沒有 provisional：每個人都有等級） */
export const LEADERBOARD_TIER_KEYS = Object.freeze(TIERS.map((t) => t.key))

const START = RATING_DEFAULTS.startRating
const round2 = (n) => Math.round(n * 100) / 100
const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0)

/**
 * 前 N%：名次 ÷ 上榜人數，無條件進位成整數，最少 1。
 * 用整數運算（名次 × 100 ÷ 人數）：浮點的 7 ÷ 100 × 100 會變成 7.000000000000001，進位後多出 1%。
 * 並列的名次是「最前面那一名」，所以並列的人前 N% 相同。
 */
export function percentileOf(rank, total) {
  const r = Math.trunc(Number(rank))
  const n = Math.trunc(Number(total))
  if (!Number.isFinite(r) || !Number.isFinite(n) || r < 1 || n < 1) return null
  return Math.max(1, Math.ceil((r * 100) / n))
}

/**
 * 全站名次。
 *   ratings：manager_ratings 的列 [{ manager_id, rating, games, last_batch_date }]（不必先篩場數，這裡會再篩一次）
 *   hiddenIds：選擇隱藏的玩家 id（Set 或陣列）
 * 回傳 { total, ranked }：ranked 是所有上榜玩家（含隱藏者），依分數由高到低；同分依完成場數多、manager_id 排（順序穩定）。
 * 每筆 { manager_id, rating（2 位小數）, games, tier, rank, hidden, last_batch_date }。
 */
export function rankEligible(ratings, { hiddenIds = [], minGames = LEADERBOARD_MIN_GAMES, tierOpts } = {}) {
  const hidden = hiddenIds instanceof Set ? hiddenIds : new Set(hiddenIds || [])
  const rows = []
  for (const r of ratings || []) {
    if (!r || r.manager_id == null) continue
    const games = Math.max(0, Math.trunc(Number(r.games) || 0))
    if (games < minGames) continue
    // 異常積分（無法轉成有限數字）視為起始分數，與聯盟內排行一致：不丟例外、不把人從榜單藏起來
    const raw = finiteRating(r.rating) ?? START
    rows.push({
      manager_id: r.manager_id,
      raw,
      rating: round2(raw),
      games,
      tier: tierOf(raw, games, tierOpts).key, // 等級用原始積分（549.998 是白銀，不能先四捨五入成 550.00）
      hidden: hidden.has(r.manager_id),
      last_batch_date: r.last_batch_date ?? null,
    })
  }
  rows.sort((a, b) => (b.rating - a.rating) || (b.games - a.games) || cmp(String(a.manager_id), String(b.manager_id)))
  const ranks = rankWithTies(rows.map((p) => p.rating))
  const ranked = rows.map(({ raw: _raw, ...p }, i) => ({ ...p, rank: ranks[i] }))
  return { total: ranked.length, ranked }
}

/**
 * 查詢參數 → { page, pageSize, tier }。不合法就丟 RangeError（呼叫端轉成 400）。
 * page 從 1 開始（預設 1）；pageSize 預設 50、最多 100；tier 空白＝全部。
 */
export function parseLeaderboardQuery(query = {}) {
  const intOf = (value, name, fallback, min, max) => {
    if (value === undefined || value === null || value === '') return fallback
    const n = Number(value)
    if (!Number.isInteger(n) || n < min || n > max) throw new RangeError(`${name} 不正確`)
    return n
  }
  const page = intOf(query.page, 'page', 1, 1, 100000)
  const pageSize = intOf(query.pageSize, 'pageSize', LEADERBOARD_PAGE_SIZE_DEFAULT, 1, LEADERBOARD_PAGE_SIZE_MAX)
  let tier = null
  if (query.tier !== undefined && query.tier !== null && query.tier !== '' && query.tier !== 'all') {
    if (!LEADERBOARD_TIER_KEYS.includes(query.tier)) throw new RangeError('tier 不正確')
    tier = query.tier
  }
  return { page, pageSize, tier }
}

/**
 * 榜單列表的一頁：只列「沒有隱藏」的玩家，可再依等級篩選；名次沿用全站名次（不重新編號）。
 * 回傳 { rows, listTotal, page, pageSize, pages, hasMore }：listTotal ＝ 篩選後可見的人數。
 */
export function selectPage(ranked, { tier = null, page = 1, pageSize = LEADERBOARD_PAGE_SIZE_DEFAULT } = {}) {
  const visible = (ranked || []).filter((p) => !p.hidden && (!tier || p.tier === tier))
  const pages = Math.max(1, Math.ceil(visible.length / pageSize))
  const start = (page - 1) * pageSize
  const rows = visible.slice(start, start + pageSize)
  return { rows, listTotal: visible.length, page, pageSize, pages, hasMore: start + rows.length < visible.length }
}

/**
 * 讀到一頁之後該不該換頁：要求的頁碼超過總頁數（例如自己或別人剛選擇隱藏，最後一頁變空）就回到最後一頁。
 *   requested：剛剛要求的頁碼；pages：伺服器回的總頁數（selectPage 保證至少 1）
 * 回傳要改去的頁碼；頁碼有效、不用換時回 null。
 */
export function correctedPage(requested, { pages } = {}) {
  const last = Math.max(1, Math.trunc(Number(pages)) || 1)
  const p = Math.trunc(Number(requested))
  if (!Number.isFinite(p) || p < 1) return 1
  return p > last ? last : null
}

/**
 * 「我的名次」。
 *   ranked／total：rankEligible 的結果；ratingRow：我自己的 manager_ratings 列（沒有就是新帳號）；hidden：我是否選擇隱藏
 * 已上榜：{ provisional: false, rank, percentile, rating, games, tier, hidden, last_batch_date }
 * 尚未上榜（還沒有已結算對戰）：{ provisional: true（＝不在榜上，欄位名稱沿用）, rating, games, tier（仍有等級，起始分＝白銀）, hidden, last_batch_date }
 */
export function buildMe({ meId, ranked, total, ratingRow, hidden }) {
  const row = (ranked || []).find((p) => p.manager_id === meId)
  if (row) {
    return {
      provisional: false,
      rank: row.rank,
      percentile: percentileOf(row.rank, total),
      rating: row.rating,
      games: row.games,
      tier: row.tier,
      hidden: Boolean(hidden),
      last_batch_date: row.last_batch_date,
    }
  }
  const raw = (ratingRow ? finiteRating(ratingRow.rating) : null) ?? START
  const games = ratingRow ? Math.max(0, Math.trunc(Number(ratingRow.games) || 0)) : 0
  return {
    provisional: true,
    rating: round2(raw),
    games,
    tier: tierOf(raw, games).key,
    hidden: Boolean(hidden),
    last_batch_date: ratingRow?.last_batch_date ?? null,
  }
}
