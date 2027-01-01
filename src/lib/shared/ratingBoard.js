import { RATING_DEFAULTS, tierOf } from './rating.js'

// 聯盟內積分排行的純函式（issue #484 PR 6）：把「聯盟成員」「manager_ratings」「最近一個結算日的歷史」合成排行榜。
// 不碰資料庫、不讀時間。沒有 manager_ratings 列的成員視為新帳號：500 分、0 場、定位中。

const START = RATING_DEFAULTS.startRating
const round2 = (n) => Math.round(n * 100) / 100

/**
 * 積分欄位 → 有限數字。只有「數字」或「純數字字串」算數；null、空字串、物件、陣列、布林、NaN、Infinity 都回 null。
 * 呼叫端遇到 null 用預設 500 分：資料異常時不丟例外（一個壞資料不該讓整個聯盟的排行打不開），
 * 也不把成員從榜單藏起來（藏起來比顯示一個預設值更難發現問題）。
 */
export function finiteRating(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value)
    return Number.isFinite(n) ? n : null
  }
  return null
}

/**
 * 最近一個結算日的變動（Σ 這場對戰的 delta ＋ 錨點拉回量）。
 * rows：manager_rating_history 的 { manager_id, batch_date, delta, anchor_pull }；
 * lastBatchDates：Map 或物件，manager_id → manager_ratings.last_batch_date。
 * 只加總「結算日 === 該玩家最近結算日」的列；沒有任何列的玩家不在結果裡（呼叫端視為 null）。
 */
export function lastBatchDeltas(rows, lastBatchDates) {
  const lastOf = (id) => (lastBatchDates instanceof Map ? lastBatchDates.get(id) : lastBatchDates?.[id])
  const sums = new Map()
  for (const r of rows || []) {
    const last = lastOf(r.manager_id)
    if (!last || String(r.batch_date).slice(0, 10) !== String(last).slice(0, 10)) continue
    sums.set(r.manager_id, (sums.get(r.manager_id) ?? 0) + (Number(r.delta) || 0) + (Number(r.anchor_pull) || 0))
  }
  return sums
}

/**
 * 標準競賽排名（同分並列、下一名跳號：1、2、2、4）。values 要已由高到低排序；
 * 以四捨五入到小數 2 位的值判斷同分（顯示精度之下的差異不當成名次差距）。
 */
export function rankWithTies(values) {
  const ranks = []
  for (let i = 0; i < values.length; i++) {
    if (i > 0 && round2(values[i]) === round2(values[i - 1])) ranks.push(ranks[i - 1])
    else ranks.push(i + 1)
  }
  return ranks
}

/**
 * 組出聯盟內的積分排行。
 *   members：[{ manager_id, nickname }]（聯盟內的暱稱，不放 email 與帳號名稱）
 *   ratings：[{ manager_id, rating, games, last_batch_date }]（manager_ratings 的列；沒有列的成員用預設）
 *   deltas：Map（manager_id → 最近一個結算日的變動，來自 lastBatchDeltas）
 * 回傳 { hasData, players }：players 依戰績分由高到低（同分依完成場數多、暱稱、manager_id 排，順序穩定），
 * 每筆 { manager_id, nickname, rating, games, tier, rank, delta_last }。
 * hasData：聯盟裡有成員就是 true（沒有定位期：每個人一開始就有 500 分與等級，0 場也顯示；只有「沒有成員」才是空榜）。
 */
export function buildLeagueBoard({ members, ratings, deltas, tierOpts }) {
  const ratingOf = new Map((ratings || []).map((r) => [r.manager_id, r]))
  const rows = (members || []).map((m) => {
    const r = ratingOf.get(m.manager_id)
    // 等級一律用「原始積分」判定（549.998 是白銀，不能先四捨五入成 550.00 變成黃金）；
    // 輸出的 rating 與排序、並列判斷才用小數 2 位（顯示精度）。
    const rawRating = (r ? finiteRating(r.rating) : null) ?? START
    const games = r ? Math.max(0, Math.trunc(Number(r.games) || 0)) : 0
    const delta = deltas?.get(m.manager_id)
    return {
      manager_id: m.manager_id,
      nickname: m.nickname ?? '',
      rating: round2(rawRating),
      games,
      tier: tierOf(rawRating, games, tierOpts).key,
      delta_last: delta === undefined ? null : round2(delta),
    }
  })
  // 同分同場數時依暱稱、再依 manager_id 的字元順序排（不用 localeCompare：不同環境的 ICU 排序規則不同，順序會不一致）
  const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0)
  rows.sort((a, b) => (b.rating - a.rating)
    || (b.games - a.games)
    || cmp(String(a.nickname), String(b.nickname))
    || cmp(String(a.manager_id), String(b.manager_id)))
  const ranks = rankWithTies(rows.map((p) => p.rating))
  const players = rows.map((p, i) => ({ ...p, rank: ranks[i] }))
  return { hasData: players.length > 0, players }
}
