import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/supabaseAdmin'
import { requireLeagueRole, LEAGUE_ADMIN_ROLES, getSessionUserId } from '@/lib/auth'
import { checkLeagueJoinable, checkSeatFor, insertLeagueMember, settleStaleJoinRequests } from '@/lib/leagueJoin'

// 加入審核：聯盟的管理員與共同管理員（所有管理員）都可以看申請、核准或拒絕。
// 網站管理員（admin 資料表）也可以代為審核。
async function requireReviewer(leagueId) {
  const auth = await requireLeagueRole(leagueId, LEAGUE_ADMIN_ROLES)
  if (!auth.errorResponse) return auth
  const userId = await getSessionUserId()
  if (userId) {
    const { data: adminRow } = await supabaseAdmin.from('admin').select('manager_id').eq('manager_id', userId).maybeSingle()
    if (adminRow) return { userId, role: 'site-admin' }
  }
  return auth
}

export async function GET(_request, { params }) {
  const { leagueId } = await params
  const auth = await requireReviewer(leagueId)
  if (auth.errorResponse) return auth.errorResponse

  await settleStaleJoinRequests(leagueId)
  const { data: ls } = await supabaseAdmin.from('league_settings').select('public_join_requires_approval').eq('league_id', leagueId).maybeSingle()
  const requiresApproval = ls?.public_join_requires_approval === 'Yes'
  const { data, error } = await supabaseAdmin
    .from('league_join_requests').select('id, manager_id, created_at').eq('league_id', leagueId).eq('status', 'pending').order('created_at', { ascending: true })
  if (error) return NextResponse.json({ success: true, requests: [], unavailable: true, requires_approval: requiresApproval }) // 資料表還沒建（SQL 未執行）：當作沒有申請
  const ids = (data || []).map((r) => r.manager_id)
  const { data: managers } = ids.length ? await supabaseAdmin.from('managers').select('manager_id, name').in('manager_id', ids) : { data: [] }
  const nameBy = Object.fromEntries((managers || []).map((m) => [m.manager_id, m.name]))
  return NextResponse.json({ success: true, requests: (data || []).map((r) => ({ ...r, name: nameBy[r.manager_id] || '—' })), requires_approval: requiresApproval })
}

// body: { request_id, action: 'approve' | 'reject' }
export async function POST(request, { params }) {
  const { leagueId } = await params
  const auth = await requireReviewer(leagueId)
  if (auth.errorResponse) return auth.errorResponse

  const { request_id: requestId, action } = await request.json().catch(() => ({}))
  if (!requestId || !['approve', 'reject'].includes(action)) {
    return NextResponse.json({ success: false, error: '缺少申請編號或動作' }, { status: 400 })
  }

  const { data: req } = await supabaseAdmin
    .from('league_join_requests').select('id, manager_id, status').eq('id', requestId).eq('league_id', leagueId).maybeSingle()
  if (!req) return NextResponse.json({ success: false, error: '找不到這筆申請' }, { status: 404 })
  if (req.status !== 'pending') return NextResponse.json({ success: false, error: '這筆申請已經處理過了' }, { status: 409 })

  // 先「搶」到這筆申請（條件式更新）：兩位管理員同時按，只有一個會成功
  const { data: claimed } = await supabaseAdmin
    .from('league_join_requests')
    .update({ status: action === 'approve' ? 'approved' : 'rejected', decided_at: new Date().toISOString(), decided_by: auth.userId })
    .eq('id', requestId).eq('status', 'pending').select('id')
  if (!claimed || claimed.length === 0) {
    return NextResponse.json({ success: false, error: '這筆申請已經被其他管理員處理了' }, { status: 409 })
  }

  if (action === 'approve') {
    const undo = async () => {
      await supabaseAdmin.from('league_join_requests').update({ status: 'pending', decided_at: null, decided_by: null }).eq('id', requestId)
    }
    const joinable = await checkLeagueJoinable(leagueId)
    if (joinable.error) { await undo(); return NextResponse.json({ success: false, error: joinable.error }, { status: joinable.status }) }
    // 已經是成員了（例如又用邀請連結加入）：申請視為完成，不用再寫入
    if (!joinable.memberIds.includes(req.manager_id)) {
      const seat = checkSeatFor(joinable, req.manager_id)
      if (!seat.ok) {
        await undo()
        return NextResponse.json({ success: false, error: `${seat.error}，無法核准` }, { status: seat.status })
      }
      const inserted = await insertLeagueMember(leagueId, req.manager_id)
      if (inserted.error) { await undo(); return NextResponse.json({ success: false, error: inserted.error }, { status: inserted.status }) }
    }
  }
  return NextResponse.json({ success: true, action })
}
