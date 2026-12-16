import { withApi } from '@/lib/server/handler'
import { refreshMatchupScores } from '@/lib/server/domains/adminCpbl'

// 對戰比分結算 ＋ 排名刷新（資料庫函式 run_matchup_refresh，見 supabase/migrations/20261216_run_matchup_refresh.sql）。只有網站管理員。
// 呼叫端：後台「數據登錄」頁（每場登錄成功後、以及手動按鈕）。換日那一次由資料庫排程 matchup-rollover 負責。
// 如果資料庫還沒有 run_matchup_refresh（還沒執行 20261216），退回只結算對戰（原本的行為），不會壞掉。
//   POST → { message, standings_refreshed, seconds, updated_at }
export const POST = withApi(async () => refreshMatchupScores(),
  { access: 'siteAdmin', label: 'Update Matchup Scores API', fallback: '伺服器發生錯誤' })
