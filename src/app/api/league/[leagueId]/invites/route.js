import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { requireLeagueAdminOrSite, isMissingSchema, RENEW_SQL_HINT, jsonError } from '@/lib/server/leagueRenew'
import { checkLeagueJoinable } from '@/lib/server/leagueJoin'
import { friendlyError } from '@/lib/shared/apiError'

// 聯盟邀請的管理（管理員／共同管理員／網站管理員）。
//   GET   → { pending: [{ id, manager_id, name, created_at, invited_by_name }], candidates: [{ manager_id, name }], max_teams, member_count }
//           candidates＝續開來源聯盟（去年）的成員裡，還沒加入、也還沒被邀請的人。沒有續開來源的聯盟，candidates 是空的（用邀請連結邀請）。
//   POST  { action: 'invite', manager_ids: [...] }  → 邀請（會自動通知對方）
//         { action: 'invite_by', identifier }       → 用對方的註冊信箱或使用者 ID 邀請（任何聯盟都能用，不限續開）
//         { action: 'remind', invite_id }           → 再提醒：重新送一則通知給還沒回覆的人（同一筆邀請 REMIND_COOLDOWN_HOURS 小時內只能提醒一次）
//         { action: 'cancel', invite_id }           → 取消還沒接受的邀請（對方未讀的邀請／提醒通知會一起刪掉）
// 邀請會先占一個席位（成員 + 邀請中 ≤ 隊伍數上限），所以名額快滿時要先取消邀請才能再加別人。
const REMIND_COOLDOWN_HOURS = 6
const DAILY_INVITE_LIMIT = 30 // 每個聯盟 24 小時內最多發出幾筆邀請（防止亂發、取消再發洗版）
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// 邀請會先占席位：還能再邀請幾人
function roomFor(joinable) {
  const max = Number(joinable.settings?.max_teams) || 0
  return { max, members: joinable.memberIds.length, reserved: (joinable.reservedIds || []).length, room: max - joinable.memberIds.length - (joinable.reservedIds || []).length }
}
function fullMessage(r, wanted) {
  return r.room <= 0
    ? `名額已滿：${r.members} 位成員 + ${r.reserved} 位邀請中 = 上限 ${r.max} 隊。要邀請別人，請先取消其中一個邀請`
    : `名額不足：目前 ${r.members} 位成員 + ${r.reserved} 位邀請中，上限 ${r.max} 隊，最多還能再邀請 ${r.room} 人（這次想邀請 ${wanted} 人）`
}

// 用註冊信箱或使用者 ID 找人。找不到、格式不對都回 { error }
async function findManagerByIdentifier(raw) {
  const text = String(raw || '').trim()
  if (!text) return { error: '請輸入對方的註冊信箱或使用者 ID' }
  if (text.includes('@')) {
    const escaped = text.replace(/[\\%_]/g, (c) => `\\${c}`)
    const { data } = await supabaseAdmin.from('managers').select('manager_id, name').ilike('email_address', escaped).limit(2)
    if (!data?.length) return { error: '找不到這位玩家，請確認註冊信箱是否正確' }
    if (data.length > 1) return { error: '這個信箱對應到多個帳號，請改用使用者 ID 邀請' }
    return { manager: data[0] }
  }
  if (UUID_RE.test(text)) {
    const { data } = await supabaseAdmin.from('managers').select('manager_id, name').eq('manager_id', text.toLowerCase()).maybeSingle()
    return data ? { manager: data } : { error: '找不到這位玩家，請確認使用者 ID 是否正確' }
  }
  return { error: '請輸入對方的註冊信箱（含 @）或使用者 ID（個人資料頁可以複製）' }
}

// 最近一次提醒（或邀請）的時間，算冷卻用
async function lastRemindAt(inviteIds) {
  const out = {}
  if (!inviteIds.length) return out
  const { data } = await supabaseAdmin.from('notifications').select('dedupe_key, created_at').like('dedupe_key', 'invite-remind:%').order('created_at', { ascending: false }).limit(2000)
  for (const n of data || []) {
    const id = String(n.dedupe_key).split(':')[1]
    if (inviteIds.includes(id) && !out[id]) out[id] = n.created_at
  }
  return out
}

async function settleInvites(leagueId) {
  // 已經是成員（例如用邀請連結加入）但邀請還掛著 → 標成已接受
  const { data: pend } = await supabaseAdmin.from('league_invites').select('id, manager_id').eq('league_id', leagueId).eq('status', 'pending')
  if (!pend?.length) return pend || []
  const { data: members } = await supabaseAdmin.from('league_members').select('manager_id').eq('league_id', leagueId)
  const inLeague = new Set((members || []).map((m) => m.manager_id))
  const done = pend.filter((p) => inLeague.has(p.manager_id)).map((p) => p.id)
  if (done.length) await supabaseAdmin.from('league_invites').update({ status: 'accepted', decided_at: new Date().toISOString() }).in('id', done).eq('status', 'pending')
  return pend.filter((p) => !inLeague.has(p.manager_id))
}

export async function GET(_request, { params }) {
  try {
    const { leagueId } = await params
    const auth = await requireLeagueAdminOrSite(leagueId)
    if (auth.errorResponse) return auth.errorResponse

    const { data: settings } = await supabaseAdmin.from('league_settings').select('max_teams, renewed_from').eq('league_id', leagueId).maybeSingle()
    const { data: members } = await supabaseAdmin.from('league_members').select('manager_id').eq('league_id', leagueId)
    const memberIds = new Set((members || []).map((m) => m.manager_id))

    const probe = await supabaseAdmin.from('league_invites').select('id').limit(1)
    if (probe.error) {
      if (isMissingSchema(probe.error)) return NextResponse.json({ success: true, unavailable: true, pending: [], candidates: [], max_teams: settings?.max_teams || 0, member_count: memberIds.size })
      throw probe.error
    }

    const pendingRows = await settleInvites(leagueId)
    const ids = [...new Set(pendingRows.map((p) => p.manager_id))]
    const { data: full } = await supabaseAdmin.from('league_invites').select('id, manager_id, invited_by, created_at').eq('league_id', leagueId).eq('status', 'pending').order('created_at', { ascending: true })
    const nameIds = [...new Set([...(full || []).flatMap((r) => [r.manager_id, r.invited_by]).filter(Boolean)])]
    const { data: mgrs } = nameIds.length ? await supabaseAdmin.from('managers').select('manager_id, name').in('manager_id', nameIds) : { data: [] }
    const nameBy = Object.fromEntries((mgrs || []).map((m) => [m.manager_id, m.name]))
    const reminded = await lastRemindAt((full || []).map((r) => r.id))
    const pending = (full || []).filter((r) => ids.includes(r.manager_id)).map((r) => {
      const last = reminded[r.id] || r.created_at
      return {
        id: r.id, manager_id: r.manager_id, name: nameBy[r.manager_id] || '—', created_at: r.created_at, invited_by_name: nameBy[r.invited_by] || null,
        last_reminded_at: reminded[r.id] || null, can_remind_at: new Date(new Date(last).getTime() + REMIND_COOLDOWN_HOURS * 3600 * 1000).toISOString(),
      }
    })

    // 可以邀請的人：續開來源聯盟的成員，扣掉已經加入的、已經被邀請的
    let candidates = []
    if (settings?.renewed_from) {
      const { data: old } = await supabaseAdmin.from('league_members').select('manager_id, nickname').eq('league_id', settings.renewed_from)
      const invited = new Set(pending.map((p) => p.manager_id))
      candidates = (old || []).filter((m) => !memberIds.has(m.manager_id) && !invited.has(m.manager_id)).map((m) => ({ manager_id: m.manager_id, name: m.nickname || '—' }))
    }
    return NextResponse.json({ success: true, pending, candidates, max_teams: settings?.max_teams || 0, member_count: memberIds.size })
  } catch (err) {
    console.error('[invites] 讀取失敗：', err)
    return jsonError(friendlyError(err, '讀取邀請失敗'), 500)
  }
}

export async function POST(request, { params }) {
  try {
    const { leagueId } = await params
    const auth = await requireLeagueAdminOrSite(leagueId)
    if (auth.errorResponse) return auth.errorResponse
    const body = await request.json().catch(() => ({}))

    if (body.action === 'cancel') {
      if (!body.invite_id) return jsonError('缺少邀請編號', 400)
      const { data: inv } = await supabaseAdmin.from('league_invites').select('manager_id').eq('id', body.invite_id).eq('league_id', leagueId).eq('status', 'pending').maybeSingle()
      const { data, error } = await supabaseAdmin.from('league_invites')
        .update({ status: 'cancelled', decided_at: new Date().toISOString() })
        .eq('id', body.invite_id).eq('league_id', leagueId).eq('status', 'pending').select('id')
      if (error) return isMissingSchema(error) ? jsonError(RENEW_SQL_HINT, 503) : jsonError(friendlyError(error, '取消邀請失敗'), 500)
      if (!data?.length) return jsonError('這筆邀請已經處理過了（對方可能已接受或婉拒）', 409)
      // 提醒通知也一併收回（只刪還沒讀的；已經推到手機的收不回來）
      if (inv?.manager_id) await supabaseAdmin.from('notifications').delete().eq('manager_id', inv.manager_id).like('dedupe_key', `invite-remind:${body.invite_id}:%`).is('read_at', null)
      return NextResponse.json({ success: true })
    }

    if (body.action === 'remind') {
      if (!body.invite_id) return jsonError('缺少邀請編號', 400)
      const { data: inv } = await supabaseAdmin.from('league_invites').select('id, manager_id, created_at').eq('id', body.invite_id).eq('league_id', leagueId).eq('status', 'pending').maybeSingle()
      if (!inv) return jsonError('這筆邀請已經處理過了（對方可能已接受、婉拒或已取消）', 409)
      const joinable = await checkLeagueJoinable(leagueId)
      if (joinable.error) return jsonError(joinable.error, joinable.status)
      const last = (await lastRemindAt([inv.id]))[inv.id] || inv.created_at
      const nextAt = new Date(last).getTime() + REMIND_COOLDOWN_HOURS * 3600 * 1000
      if (Date.now() < nextAt) {
        const hrs = Math.ceil((nextAt - Date.now()) / 3600000)
        return jsonError(`剛提醒過了，約 ${hrs} 小時後才能再提醒`, 429)
      }
      const [{ data: lg }, { data: me }] = await Promise.all([
        supabaseAdmin.from('league_settings').select('league_name').eq('league_id', leagueId).maybeSingle(),
        supabaseAdmin.from('managers').select('name').eq('manager_id', auth.userId).maybeSingle(),
      ])
      const dedupe = `invite-remind:${inv.id}:${Date.now()}`
      const { error: rpcErr } = await supabaseAdmin.rpc('notify_one', {
        p_manager: inv.manager_id, p_league: leagueId, p_kind: 'league',
        p_title: `提醒：「${lg?.league_name || '聯盟'}」還在等你回覆邀請`,
        p_body: `${me?.name || '管理員'} 邀請你加入，點進去看規則並決定要不要加入`,
        p_link: `/invite/${inv.id}`, p_dedupe: dedupe,
      })
      if (rpcErr) return jsonError(friendlyError(rpcErr, '提醒失敗'), 500)
      // 邀請提醒不受對方的個別開關與靜音影響；只有管理員把全站通知總開關關閉時才不會產生，要誠實回報
      const { data: made } = await supabaseAdmin.from('notifications').select('id').eq('manager_id', inv.manager_id).eq('dedupe_key', dedupe).maybeSingle()
      if (!made) return NextResponse.json({ success: true, delivered: false, message: '網站的通知目前被管理員暫停，沒有送出提醒，請改用其他方式聯絡對方' })
      return NextResponse.json({ success: true, delivered: true, message: '已重新提醒' })
    }

    if (body.action === 'invite_by') {
      const found = await findManagerByIdentifier(body.identifier)
      if (found.error) return jsonError(found.error, 404)
      const target = found.manager
      const joinable = await checkLeagueJoinable(leagueId)
      if (joinable.error) return jsonError(joinable.error, joinable.status)
      if (joinable.memberIds.includes(target.manager_id)) return jsonError(`${target.name} 已經是聯盟成員了`, 400)
      const { data: existing } = await supabaseAdmin.from('league_invites').select('id').eq('league_id', leagueId).eq('manager_id', target.manager_id).eq('status', 'pending').maybeSingle()
      if (existing) return jsonError(`已經邀請過 ${target.name} 了，可以在下方按「再提醒」`, 409)
      const r = roomFor(joinable)
      if (r.room < 1) return jsonError(fullMessage(r, 1), 400)
      const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
      const { count: recent } = await supabaseAdmin.from('league_invites').select('id', { count: 'exact', head: true }).eq('league_id', leagueId).gte('created_at', since)
      if ((recent || 0) >= DAILY_INVITE_LIMIT) return jsonError(`今天發出的邀請太多了（24 小時內最多 ${DAILY_INVITE_LIMIT} 筆），請明天再試`, 429)
      const { error } = await supabaseAdmin.from('league_invites').insert({ league_id: leagueId, manager_id: target.manager_id, invited_by: auth.userId })
      if (error) return isMissingSchema(error) ? jsonError(RENEW_SQL_HINT, 503) : jsonError(friendlyError(error, '邀請失敗'), 500)
      return NextResponse.json({ success: true, invited: 1, name: target.name })
    }

    if (body.action === 'invite') {
      const ids = [...new Set((Array.isArray(body.manager_ids) ? body.manager_ids : []).filter((x) => typeof x === 'string'))]
      if (!ids.length) return jsonError('請選擇要邀請的人', 400)
      const joinable = await checkLeagueJoinable(leagueId)
      if (joinable.error) return jsonError(joinable.error, joinable.status)

      const { data: settings } = await supabaseAdmin.from('league_settings').select('renewed_from').eq('league_id', leagueId).maybeSingle()
      if (!settings?.renewed_from) return jsonError('這個聯盟不是續開來的，請用邀請連結邀請玩家', 400)
      const { data: old } = await supabaseAdmin.from('league_members').select('manager_id').eq('league_id', settings.renewed_from)
      const allowed = new Set((old || []).map((m) => m.manager_id))
      if (ids.some((id) => !allowed.has(id))) return jsonError('只能邀請續開來源聯盟的成員', 400)
      const fresh = ids.filter((id) => !joinable.memberIds.includes(id))
      if (!fresh.length) return jsonError('選的人都已經是聯盟成員了', 400)

      const rows = fresh.map((manager_id) => ({ league_id: leagueId, manager_id, invited_by: auth.userId }))
      // 已經有 pending 的就略過（唯一索引），其他照常寫入
      const { data: existing } = await supabaseAdmin.from('league_invites').select('manager_id').eq('league_id', leagueId).eq('status', 'pending').in('manager_id', fresh)
      const skip = new Set((existing || []).map((e) => e.manager_id))
      const toInsert = rows.filter((r) => !skip.has(r.manager_id))
      if (!toInsert.length) return jsonError('這些人都已經邀請過了', 409)
      // 邀請會先占席位：成員 + 已在邀請中的人 + 這次新邀請的人，不能超過隊伍數上限
      const r = roomFor(joinable)
      if (toInsert.length > r.room) return jsonError(fullMessage(r, toInsert.length), 400)
      const { error } = await supabaseAdmin.from('league_invites').insert(toInsert)
      if (error) return isMissingSchema(error) ? jsonError(RENEW_SQL_HINT, 503) : jsonError(friendlyError(error, '邀請失敗'), 500)
      return NextResponse.json({ success: true, invited: toInsert.length })
    }
    return jsonError('不支援的動作', 400)
  } catch (err) {
    console.error('[invites] 失敗：', err)
    return jsonError(friendlyError(err, '邀請失敗'), 500)
  }
}
