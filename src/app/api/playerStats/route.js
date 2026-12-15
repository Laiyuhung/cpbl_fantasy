import { withApi } from '@/lib/server/handler'
import { summarizeStats } from '@/lib/server/domains/player'

// 區間成績彙總：POST { type: 'batter'|'pitcher', from, to } → 陣列（每位球員一列）。不用登入，日期範圍有上限。
export const POST = withApi(async (request) => Response.json(await summarizeStats(await request.json())), { label: 'playerStats' })
