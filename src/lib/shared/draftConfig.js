// 選秀用的數據區間：選秀頁預設顯示的區間、玩家排名預設區間，以及資料庫停用 JS 備援流程時的自動選秀排名，都用這一個。
// 資料庫的自動選秀（draft_choose_player）用的區間寫在 supabase/migrations/20261206_draft_autopick_2026.sql 的 v_window，
// 要換區間時兩邊要一起改。
import { DRAFT_STAT_WINDOW } from './season.js'
export { DRAFT_STAT_WINDOW }

// 每輪選秀的「時限秒數」（含 10 秒緩衝）。規則與資料庫函式 draft_pick_duration_seconds 完全一致：
//   "1 Minute" → 70、"30 Seconds" → 40、讀不懂 → 70。改這裡要同步改 SQL（tests/draft-config.test.mjs 有對照表）。
export function draftPickDurationSeconds(raw) {
  const t = String(raw ?? '').toLowerCase()
  const m = t.match(/\d+/)
  const n = m ? parseInt(m[0], 10) : null
  let base = null
  if (t.includes('minute')) base = n === null ? null : n * 60
  else if (t.includes('second')) base = n
  return (base ?? 60) + 10
}
