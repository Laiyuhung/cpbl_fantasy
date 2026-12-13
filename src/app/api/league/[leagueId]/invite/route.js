import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { requireLeagueMember, LEAGUE_ADMIN_ROLES } from '@/lib/server/auth'
import { inviteCodeFor, inviteCodeExpiresAt } from '@/lib/server/inviteCode'

// 取得「今天」的邀請連結（邀請碼每天依台灣日期自動換一組）。
// 誰能取得：聯盟設定「邀請權限」= Commissioner Only → 管理員／共同管理員（網站管理員也可以）；Managers can invite → 所有成員。
export async function GET(_request, { params }) {
  const { leagueId } = await params
  const { errorResponse, role, isSiteAdmin } = await requireLeagueMember(leagueId, { withAdminFlag: true })
  if (errorResponse) return errorResponse

  const { data: settings } = await supabaseAdmin
    .from('league_settings').select('invite_permissions').eq('league_id', leagueId).maybeSingle()
  const commissionerOnly = String(settings?.invite_permissions || '').toLowerCase() === 'commissioner only'
  if (commissionerOnly && !isSiteAdmin && !LEAGUE_ADMIN_ROLES.includes(role)) {
    return NextResponse.json({ success: false, error: '這個聯盟只有管理員可以邀請成員' }, { status: 403 })
  }

  const code = inviteCodeFor(leagueId)
  return NextResponse.json({
    success: true,
    code,
    path: `/league/${leagueId}/join?code=${code}`,
    expires_at: inviteCodeExpiresAt(),
  }, { headers: { 'Cache-Control': 'no-store' } })
}
