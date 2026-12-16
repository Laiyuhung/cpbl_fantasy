// 排名、戰績、季後賽、紀錄簿的前端 API 入口（打哪支、帶什麼）。傳輸與錯誤處理在 apiFetch；失敗一律丟 ApiClientError（中文 message）。
import { apiFetch } from '@/lib/client/apiFetch'

/** 目前戰績排名 → { standings } */
export function getStandings(leagueId) {
  return apiFetch(`/api/league/${leagueId}/standings`, { fallbackError: '讀取戰績失敗' })
}

/** 即時戰績（含本週進行中的比分）→ { standings } */
export function getLiveStandings(leagueId) {
  return apiFetch(`/api/league/${leagueId}/standings/live`, { fallbackError: '讀取即時戰績失敗' })
}

/** 最終名次 → { finalStandings } */
export function getFinalStandings(leagueId) {
  return apiFetch(`/api/league/${leagueId}/final-standings`, { fallbackError: '讀取最終名次失敗' })
}

/** 季後賽對戰（依 matchup id）→ { matchups } */
export function getPlayoffMatchups(leagueId, matchupIds) {
  return apiFetch(`/api/league/${leagueId}/playoff-matchups`, { query: { ids: matchupIds.join(',') }, fallbackError: '讀取季後賽對戰失敗' })
}

/** 季後賽＋排名賽對戰圖 → { plan } */
export function getPlayoffPlan(leagueId) {
  return apiFetch(`/api/league/${leagueId}/playoff-plan`, { fallbackError: '讀取季後賽賽程失敗' })
}

/** 紀錄簿：賽程、對戰、每週數據、成員與設定 */
export function getRecordBook(leagueId) {
  return apiFetch(`/api/league/${leagueId}/record-book`, { fallbackError: '載入紀錄失敗' })
}

/** 某個數據區間的球員排名 → { rankings: [{ player_id, rank }] } */
export function getPlayerRankings(leagueId, timeWindow, { cache } = {}) {
  return apiFetch(`/api/league/${leagueId}/rankings`, { query: { time_window: timeWindow }, cache, fallbackError: '讀取排名失敗' })
}

/** 各隊依類別的 z 分數排名（選秀室用）→ { categories, teams } */
export function getTeamRankings(leagueId, timeWindow) {
  return apiFetch(`/api/league/${leagueId}/team-rankings`, { query: { time_window: timeWindow }, fallbackError: '讀取失敗' })
}

/** 鎖定／解除鎖定隊伍（主委／副主委） */
export function setLeagueFinalized(leagueId, isFinalized) {
  return apiFetch(`/api/league/${leagueId}/finalized`, { method: 'PATCH', body: { is_finalized: isFinalized }, fallbackError: '發生錯誤，請再試一次。' })
}

// ── 歷史賽季（/api/history/*）──

/** 歷史賽季總覽：依賽季分組的歷史聯盟＋跨賽季個人成績 → { isSiteAdmin, archived, overview, seasons }。includeTest 只有網站管理員有效 */
export function getHistoryOverview({ includeTest = false } = {}) {
  return apiFetch('/api/history', { query: { includeTest: includeTest ? '1' : undefined }, fallbackError: '讀取失敗' })
}

/** 單一歷史聯盟的概況（設定、成員、戰績、賽程、季後賽）。沒參加過 → 403、不是歷史聯盟 → 404（ApiClientError.status） */
export function getHistoryLeague(leagueId) {
  return apiFetch(`/api/history/${leagueId}`, { fallbackError: '讀取失敗' })
}

/** 這個聯盟有沒有歷史頁可以看 → { available, season } */
export function getHistoryAvailability(leagueId) {
  return apiFetch(`/api/history/${leagueId}/available`, { fallbackError: '讀取失敗' })
}

/** 同一個盟的歷年排名 → { series_id, seasons, joined_seasons, ... } */
export function getHistorySeries(leagueId) {
  return apiFetch(`/api/history/${leagueId}/series`, { fallbackError: '讀取歷年排名失敗' })
}

/** 歷史聯盟的對戰：不帶 week → 整季比分 { matchups }；帶 week → 那一週含各類別 { categories_available, matchups } */
export function getHistoryMatchups(leagueId, week) {
  return apiFetch(`/api/history/${leagueId}/matchups`, { query: { week }, fallbackError: '讀取對戰失敗' })
}

/** 歷史聯盟的異動紀錄 → { counts, transactions } */
export function getHistoryTransactions(leagueId) {
  return apiFetch(`/api/history/${leagueId}/transactions`, { fallbackError: '讀取失敗' })
}

/** 歷史聯盟的選秀結果 → { draft, picks } */
export function getHistoryDraft(leagueId) {
  return apiFetch(`/api/history/${leagueId}/draft`, { fallbackError: '讀取失敗' })
}
