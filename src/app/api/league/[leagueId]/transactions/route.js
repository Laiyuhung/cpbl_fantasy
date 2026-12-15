import { withApi } from '@/lib/server/handler'
import { getTransactions } from '@/lib/server/domains/roster'

// 聯盟異動紀錄（加人／丟人／Waiver 結果），含球員與經理人暱稱。
export const GET = withApi(async (_request, { params }) => getTransactions((await params).leagueId), { access: 'leagueMember', label: 'league/transactions' })
