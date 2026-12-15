import { withApi } from '@/lib/server/handler'
import { getDraftPicks } from '@/lib/server/domains/draft'

// 聯盟設定頁用：所有選秀順位（含已選出的球員）與球員可守位置。只有該聯盟成員能看。
export const GET = withApi(async (_request, { params }) => getDraftPicks((await params).leagueId), { access: 'leagueMember', label: 'league/draft-picks' })
