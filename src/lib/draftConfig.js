// 選秀用的數據區間：選秀頁預設顯示的區間、玩家排名預設區間，以及資料庫停用 JS 備援流程時的自動選秀排名，都用這一個。
// 資料庫的自動選秀（draft_choose_player）用的區間寫在 supabase/migrations/20261206_draft_autopick_2026.sql 的 v_window，
// 要換區間時兩邊要一起改。
export const DRAFT_STAT_WINDOW = '2026 Season'
