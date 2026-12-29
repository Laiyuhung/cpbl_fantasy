// 玩家積分的前端 API 入口（#484 PR 6）。傳輸與錯誤處理在 apiFetch。
import { apiFetch } from '@/lib/client/apiFetch'

/** 聯盟內的玩家積分排行 → { hasData, isTestLeague, players: [{ manager_id, nickname, rating, games, tier, rank, delta_last }] } */
export function getLeagueRatings(leagueId, { signal } = {}) {
  if (!leagueId) throw new Error('缺少 leagueId')
  return apiFetch(`/api/league/${leagueId}/ratings`, { signal, fallbackError: '讀取玩家積分失敗' })
}
