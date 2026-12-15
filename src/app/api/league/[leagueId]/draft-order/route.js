import { withApi } from '@/lib/server/handler'
import { getDraftOrder } from '@/lib/server/domains/draft'

// 編輯聯盟設定頁用：選秀是否已開始、第 1 輪的選秀順序（含暱稱）。只有該聯盟成員能看。
export const GET = withApi(async (_request, { params }) => getDraftOrder((await params).leagueId), { access: 'leagueMember', label: 'league/draft-order' })
