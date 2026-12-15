import { withApi } from '@/lib/server/handler'
import { getDraftState } from '@/lib/server/domains/draft'

// 選秀狀態：尚未產生順序／開始前／進行中／已結束。讀取時順便呼叫資料庫 draft_tick_league 推進選秀（排程每 10 秒也會跑同一支）。
export const GET = withApi(async (_request, { params }) => getDraftState((await params).leagueId), { access: 'leagueMember', label: 'draft/state' })
