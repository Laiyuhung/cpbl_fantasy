// 賽季與統計區間的唯一設定：換季時主要改這裡（CURRENT_SEASON）。
// 仍寫死、換季要另外處理的：
//   · 資料庫（v_batting_summary／v_pitching_summary 的 time_window、draft_choose_player 的 v_window）與這裡的區間字串要一致
//   （交易截止日選項已由 CURRENT_SEASON 產生，見 tradeDeadline.js）
export const CURRENT_SEASON = 2027

export const RECENT_WINDOWS = ['Today', 'Yesterday', 'Last 7 Days', 'Last 14 Days', 'Last 30 Days']
export const SEASON_WINDOW = `${CURRENT_SEASON} Season`
export const SPRING_TRAINING_WINDOW = `${CURRENT_SEASON} Spring Training`
export const LAST_SEASON_WINDOW = `${CURRENT_SEASON - 1} Season`
export const SEASON_BEFORE_LAST_WINDOW = `${CURRENT_SEASON - 2} Season`

/** 統計 API 沒帶區間時的預設 */
export const DEFAULT_TIME_WINDOW = SEASON_WINDOW

/** 球員詳細頁／一般統計看得到的區間 */
export const STAT_TIME_WINDOWS = [...RECENT_WINDOWS, SEASON_WINDOW, SPRING_TRAINING_WINDOW, LAST_SEASON_WINDOW]

/** 排名（rankings）可用的區間：多一個前年（只有選秀室還在用） */
export const RANK_TIME_WINDOWS = [...STAT_TIME_WINDOWS, SEASON_BEFORE_LAST_WINDOW]

/** 選秀用的數據區間（資料庫自動選秀 draft_choose_player 的 v_window 要一起改；見 draftConfig.js） */
export const DRAFT_STAT_WINDOW = '2026 Season'
