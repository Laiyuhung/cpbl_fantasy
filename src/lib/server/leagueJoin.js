import 'server-only'
// 加入聯盟的共用檢查與寫入（直接加入、管理員核准公開加入申請都用這裡）。
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { ApiError } from '@/lib/server/handler'

/**
 * 這個聯盟現在能加入嗎？
 * 不能加入時丟 ApiError（狀態碼＋中文訊息）；可以時回傳 { settings, memberIds, reservedIds }（settings 是整列 league_settings）。
 */
export async function checkLeagueJoinable(leagueId) {
  const { data: statusData, error: statusError } = await supabaseAdmin
    .from('league_statuses').select('status').eq('league_id', leagueId).single()
  if (statusError || !statusData) throw new ApiError(404, '找不到這個聯盟')
  if (statusData.status !== 'pre-draft') throw new ApiError(400, '這個聯盟已經選秀完成，球季已開始')

  const { data: finalized } = await supabaseAdmin
    .from('league_finalized_status').select('league_id').eq('league_id', leagueId).maybeSingle()
  if (finalized) throw new ApiError(403, '這個聯盟已鎖定隊伍名單，請聯絡管理員解除鎖定')

  const { data: settings, error: settingsError } = await supabaseAdmin
    .from('league_settings').select('*').eq('league_id', leagueId).single()
  if (settingsError || !settings) throw new ApiError(500, '讀取聯盟設定失敗')

  const { data: members, error: membersError } = await supabaseAdmin
    .from('league_members').select('manager_id').eq('league_id', leagueId)
  if (membersError) throw new ApiError(500, '讀取聯盟成員失敗')

  const memberIds = (members || []).map((m) => m.manager_id)
  return { settings, memberIds, reservedIds: await loadReservedIds(leagueId, memberIds) }
}

/**
 * 被「邀請中」預留的席位：有待處理邀請、而且還不是成員的人。邀請一發出就先占一個席位，
 * 這樣名額快滿時，其他人（邀請碼、公開加入、核准申請）才不會把被邀請的人擠掉。
 * 邀請資料表還沒建（SQL 未執行）或讀取失敗時當作沒有預留。
 */
export async function loadReservedIds(leagueId, memberIds = null) {
  const { data, error } = await supabaseAdmin.from('league_invites').select('manager_id').eq('league_id', leagueId).eq('status', 'pending')
  if (error || !data) return []
  let inLeague = memberIds
  if (!inLeague) {
    const { data: members } = await supabaseAdmin.from('league_members').select('manager_id').eq('league_id', leagueId)
    inLeague = (members || []).map((m) => m.manager_id)
  }
  const have = new Set(inLeague)
  return [...new Set(data.map((r) => r.manager_id))].filter((id) => !have.has(id))
}

/**
 * 這個人現在能不能占一個席位？席位 = 成員 + 別人的待處理邀請；他自己有邀請的話，那個席位本來就是他的。
 * 不行時丟 ApiError(400)（給 joinable 用，需要 memberIds、reservedIds、settings.max_teams）。
 */
export function checkSeatFor(joinable, managerId) {
  const max = Number(joinable.settings?.max_teams) || 0
  const members = joinable.memberIds.length
  const others = (joinable.reservedIds || []).filter((id) => id !== managerId).length
  if (members >= max) throw new ApiError(400, '聯盟名額已滿')
  if (members + others >= max) {
    throw new ApiError(400, `聯盟名額已被邀請中的玩家預留（${others} 位受邀的人還沒回覆）。請等對方回覆，或請管理員先取消邀請`)
  }
}

/** join_league 函式的回傳（或錯誤）→ 呼叫端用的 { ok } 或 { error, status }（純函式，方便測試） */
export function mapJoinRpcResult(data, error) {
  if (error) { console.error('[join_league]', error); return { error: '加入聯盟失敗', status: 500 } }
  if (!data || typeof data !== 'object') return { error: '加入聯盟失敗', status: 500 }
  if (data.ok) return { ok: true }
  return { error: data.error || '加入聯盟失敗', status: Number(data.status) || 500 }
}

/**
 * 把人加進聯盟（失敗丟 ApiError）。呼叫前 route 已經先用 checkLeagueJoinable／checkSeatFor 檢查過（為了給使用者清楚的訊息），
 * 真正的「檢查名額＋新增成員」交給資料庫函式 join_league 在同一個交易、對這個聯盟上鎖後再做一次，
 * 同時加入的人不會把人數擠過上限（#112）。
 */
export async function insertLeagueMember(leagueId, managerId) {
  const { data, error } = await supabaseAdmin.rpc('join_league', { p_league_id: leagueId, p_manager_id: managerId })
  const result = mapJoinRpcResult(data, error)
  if (result.error) throw new ApiError(result.status, result.error)
}

/**
 * 清掉「已經沒意義」的待審申請（聯盟設定／狀態在申請之後改變時用）：
 *   · 申請人已經是成員（例如後來用邀請連結加入、或審核改成不需要後直接加入）→ 標成 approved
 *   · 聯盟已經不能加入（已選秀／已開打、或隊伍名單已鎖定）→ 標成 rejected
 * 其他情況（例如審核開關被關掉、聯盟改成不公開）申請照舊保留，由管理員自己決定核准或拒絕。
 * 資料表還沒建時不報錯。
 */
export async function settleStaleJoinRequests(leagueId, managerId = null) {
  let q = supabaseAdmin.from('league_join_requests').select('id, manager_id').eq('league_id', leagueId).eq('status', 'pending')
  if (managerId) q = q.eq('manager_id', managerId)
  const { data: pending, error } = await q
  if (error || !pending || pending.length === 0) return
  const now = new Date().toISOString()
  let joinable
  try {
    joinable = await checkLeagueJoinable(leagueId)
  } catch (e) {
    if (!(e instanceof ApiError)) throw e
    if (e.status === 404 || e.status === 500) return // 查不到就不動它
    await supabaseAdmin.from('league_join_requests').update({ status: 'rejected', decided_at: now })
      .in('id', pending.map((r) => r.id)).eq('status', 'pending')
    return
  }
  const already = pending.filter((r) => joinable.memberIds.includes(r.manager_id)).map((r) => r.id)
  if (already.length) {
    await supabaseAdmin.from('league_join_requests').update({ status: 'approved', decided_at: now })
      .in('id', already).eq('status', 'pending')
  }
}
