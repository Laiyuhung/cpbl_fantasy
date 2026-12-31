// 玩家積分的前端 API 入口（#484 PR 6）。傳輸與錯誤處理在 apiFetch。
import { apiFetch } from '@/lib/client/apiFetch'

/** 聯盟內的玩家積分排行 → { hasData, isTestLeague, players: [{ manager_id, nickname, rating, games, tier, rank, delta_last }] } */
export function getLeagueRatings(leagueId, { signal } = {}) {
  if (!leagueId) throw new Error('缺少 leagueId')
  return apiFetch(`/api/league/${leagueId}/ratings`, { signal, fallbackError: '讀取玩家積分失敗' })
}

/**
 * 全站積分排行（#484 PR 7）→ { hasData, total, listTotal, page, pageSize, pages, hasMore, tier,
 *   players: [{ rank, name, rating, games, tier, delta_last, isMe }], me, privacy: { available } }
 * 一律 cache: 'no-store'：回應含「我的名次」與 isMe，網址卻不含身分，同一個瀏覽器換帳號後不能沿用快取。
 */
export function getLeaderboard({ tier, page, pageSize, signal } = {}) {
  return apiFetch('/api/ratings/leaderboard', {
    query: { tier, page, pageSize },
    cache: 'no-store',
    signal,
    fallbackError: '讀取積分排行失敗',
  })
}

/** 自己的「不在排行榜顯示」設定 → { available, hide } */
export function getRatingPrivacy({ signal } = {}) {
  return apiFetch('/api/user/rating-privacy', { signal, cache: 'no-store', fallbackError: '讀取排行榜設定失敗' })
}

/** 改自己的「不在排行榜顯示」→ { available: true, hide }；欄位還沒建（20270175）回 503「功能尚未啟用」 */
export function setRatingPrivacy(hide) {
  return apiFetch('/api/user/rating-privacy', { method: 'PATCH', body: { hide }, fallbackError: '儲存失敗，請稍後再試' })
}

/**
 * 個人積分頁（#484 PR 8）→ { hasData, me: { rating, games, tier }, start, curve: [{ date, rating, change, games }],
 *   recent: [{ date, change, pull, games: [{ leagueName, opponent, weekNumber, result, playoff, delta }] }] }
 * no-store：內容因人而異，網址不含身分（與 getLeaderboard 同理）。
 */
export function getMyRating({ signal } = {}) {
  return apiFetch('/api/ratings/me', { signal, cache: 'no-store', fallbackError: '讀取個人積分失敗' })
}
