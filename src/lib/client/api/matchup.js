// 對戰的前端 API 入口（打哪支、帶什麼）。傳輸與錯誤處理在 apiFetch；失敗一律丟 ApiClientError（中文 message）。
import { apiFetch } from '@/lib/client/apiFetch'

/** 某一週的所有對戰 → { matchups } */
export function getMatchups(leagueId, week) {
  return apiFetch(`/api/league/${leagueId}/matchups`, { query: { week }, fallbackError: '讀取對戰失敗' })
}

/** 某天所屬那一週、我自己那一場 → { matchup, settings, week } */
export function getMyMatchup(leagueId, date) {
  return apiFetch(`/api/league/${leagueId}/matchups/mine`, { query: { date }, cache: 'no-store', fallbackError: '讀取本週對戰失敗' })
}

/** 對戰頁：賽程與某一週（不帶 week 就是預設週）的對戰數據 → { schedule, availableWeeks, selectedWeek, matchups, settings, archived } */
export function getMatchupStats(leagueId, week) {
  return apiFetch(`/api/league/${leagueId}/matchups/stats`, { query: { week }, fallbackError: '讀取對戰數據失敗' })
}

/** 某一週各隊球員的數據明細 → { batting, pitching } */
export function getMatchupPlayerStats(leagueId, week) {
  return apiFetch(`/api/league/${leagueId}/matchups/player-stats`, { query: { week }, fallbackError: '讀取球員數據失敗' })
}

/** 即時數據模式：今天的先發名單、官網資料、已登錄成績（不走瀏覽器快取） */
export function getTodayBox(leagueId) {
  return apiFetch(`/api/league/${leagueId}/matchups/today-box`, { cache: 'no-store', fallbackError: '讀取今日數據失敗' })
}
