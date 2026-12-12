import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { getSessionUserId } from '@/lib/server/auth'
import { checkLeagueJoinable, checkSeatFor, insertLeagueMember, settleStaleJoinRequests } from '@/lib/server/leagueJoin'
import { friendlyError } from '@/lib/shared/apiError'

// 專屬邀請頁（/invite/<邀請編號>）的 API。邀請只對「被邀請的那一個人」有效：
//   · 沒登入 → 401；邀請不存在、或不是你的 → 一律回同一個 404（不透露別人的邀請存不存在）。
//   · GET  → { invite: { status }, league: {...摘要}, already_member, joinable, blocked_reason, inviter_name }
//   · POST { action: 'accept' | 'decline' }
const NOT_YOURS = '這個邀請連結無效，或這個邀請不是給你的。請確認你登入的是被邀請的帳號。'
const bad = (error, status = 400, extra = {}) => NextResponse.json({ success: false, error, ...extra }, { status })
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function loadMine(inviteId, userId) {
  if (!UUID_RE.test(inviteId)) return null
  const { data } = await supabaseAdmin.from('league_invites').select('id, league_id, manager_id, invited_by, status, created_at, decided_at').eq('id', inviteId).maybeSingle()
  return data && data.manager_id === userId ? data : null
}

export async function GET(_request, { params }) {
  try {
    const { inviteId } = await params
    const userId = await getSessionUserId()
    if (!userId) return bad('請先登入', 401)
    const invite = await loadMine(inviteId, userId)
    if (!invite) return bad(NOT_YOURS, 404)

    const [{ data: league }, { data: members }, { data: inviter }] = await Promise.all([
      supabaseAdmin.from('league_settings').select('league_id, league_name, max_teams, scoring_type, draft_type, live_draft_time, start_scoring_on, playoffs').eq('league_id', invite.league_id).maybeSingle(),
      supabaseAdmin.from('league_members').select('manager_id').eq('league_id', invite.league_id),
      supabaseAdmin.from('managers').select('name').eq('manager_id', invite.invited_by).maybeSingle(),
    ])
    const alreadyMember = (members || []).some((m) => m.manager_id === userId)

    // 還在等回覆的邀請：聯盟還能不能加入（選秀完成、鎖定名單就失效）
    let blockedReason = ''
    if (invite.status === 'pending' && !alreadyMember) {
      const joinable = await checkLeagueJoinable(invite.league_id)
      if (joinable.error) blockedReason = joinable.error
      else {
        const seat = checkSeatFor(joinable, userId)
        if (!seat.ok) blockedReason = seat.error
      }
    }
    return NextResponse.json({
      success: true,
      invite: { id: invite.id, status: invite.status, created_at: invite.created_at, decided_at: invite.decided_at },
      league: league ? { ...league, member_count: (members || []).length } : null,
      inviter_name: inviter?.name || null,
      already_member: alreadyMember,
      blocked_reason: blockedReason,
    })
  } catch (err) {
    console.error('[invite] GET 失敗：', err)
    return bad(friendlyError(err, '讀取邀請失敗'), 500)
  }
}

export async function POST(request, { params }) {
  try {
    const { inviteId } = await params
    const userId = await getSessionUserId()
    if (!userId) return bad('請先登入', 401)
    const invite = await loadMine(inviteId, userId)
    if (!invite) return bad(NOT_YOURS, 404)
    const { action } = await request.json().catch(() => ({}))
    if (!['accept', 'decline'].includes(action)) return bad('不支援的動作')

    if (invite.status !== 'pending') {
      const text = { accepted: '你已經接受這個邀請了', declined: '你已經婉拒這個邀請了', cancelled: '這個邀請已被管理員取消' }[invite.status] || '這個邀請已經處理過了'
      return bad(text, 409, { status: invite.status })
    }

    if (action === 'decline') {
      const { data, error } = await supabaseAdmin.from('league_invites').update({ status: 'declined', decided_at: new Date().toISOString() }).eq('id', invite.id).eq('status', 'pending').select('id')
      if (error) return bad(friendlyError(error, '婉拒失敗，請稍後再試'), 500)
      if (!data?.length) return bad('這個邀請已經被處理過了', 409)
      return NextResponse.json({ success: true, declined: true })
    }

    // 接受：和邀請連結加入一樣的檢查（聯盟還在選秀前、名單沒鎖定），席位是替他保留的
    const joinable = await checkLeagueJoinable(invite.league_id)
    if (joinable.error) return bad(joinable.error, joinable.status)
    if (!joinable.memberIds.includes(userId)) {
      const seat = checkSeatFor(joinable, userId)
      if (!seat.ok) return bad(seat.error, seat.status)
      const inserted = await insertLeagueMember(invite.league_id, userId)
      if (inserted.error) return bad(inserted.error, inserted.status)
    }
    await settleStaleJoinRequests(invite.league_id, userId)
    await supabaseAdmin.from('league_invites').update({ status: 'accepted', decided_at: new Date().toISOString() }).eq('id', invite.id).eq('status', 'pending')
    return NextResponse.json({ success: true, accepted: true, league_id: invite.league_id })
  } catch (err) {
    console.error('[invite] POST 失敗：', err)
    return bad(friendlyError(err, '處理失敗，請稍後再試'), 500)
  }
}
