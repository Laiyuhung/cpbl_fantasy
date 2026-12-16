import { withApi } from '@/lib/server/handler'
import { updateScheduleScore } from '@/lib/server/domains/adminCpbl'

// 後台：只改一場的比分。只有網站管理員。
//   PUT { uuid, away_team_score?, home_team_score? } → { data: 更新後的那場 }
export const PUT = withApi(async (request) => updateScheduleScore(await request.json()),
  { access: 'siteAdmin', label: 'CPBL Schedule Score API', fallback: '伺服器發生錯誤' })
