import { withApi } from '@/lib/server/handler'
import { getRecordBook } from '@/lib/server/domains/standings'

// 聯盟對戰紀錄簿：例行賽賽程、對戰、每週數據、成員。
export const GET = withApi(async (_request, { params }) => getRecordBook((await params).leagueId),
  { access: 'leagueMember', label: 'league/record-book', fallback: '發生未預期的錯誤' })
