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
 * fresh: true 時略過瀏覽器的 60 秒快取（剛改完「不在排行榜顯示」要立刻看到結果）。
 */
export function getLeaderboard({ tier, page, pageSize, fresh = false, signal } = {}) {
  return apiFetch('/api/ratings/leaderboard', {
    query: { tier, page, pageSize },
    cache: fresh ? 'no-store' : undefined,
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
