import 'server-only'
// 續開聯盟（同一個盟繼續下一個賽季）共用的伺服器端函式。
//   · 誰能續開、管理邀請：該聯盟的管理員與共同管理員，或網站管理員。
//   · 只有「已結束（finished）」的聯盟能續開，而且一個聯盟只能續開一次（league_settings.renewed_from 唯一）。
//   · 資料表／欄位還沒建（SQL 20270107 未執行）時不丟錯，回傳 unavailable，畫面顯示提示。
import { LEAGUE_ADMIN_ROLES } from '@/lib/server/auth'
import { normalizeRosterPositions } from '@/lib/shared/rosterSlots'
import { FLAGS, getFlag } from '@/lib/server/systemFlags'
import { loadCreateCutoff } from '@/lib/server/createSeasonGate'
import { createClosedMessage } from '@/lib/shared/createCutoff'
import * as repo from './repo'

export const RENEW_KEY = FLAGS.renew.key

/** 續開開關（後台設定）：沒有這一列或讀取失敗＝關閉，避免賽季一結束大家就續開 */
export async function isRenewOpen() {
  return (await getFlag('renew')) // 預設與讀取失敗都是關閉
}

export const RENEW_SQL_HINT = '資料庫還沒更新：需要先執行 supabase/migrations/20270107_league_renew.sql'

export const isMissingSchema = (error) => Boolean(error) && (
  error.code === '42P01' || error.code === '42703' || error.code === 'PGRST205' || error.code === 'PGRST204'
  || /does not exist|Could not find the (table|column)/i.test(error.message || ''))

/** 這個人是不是該聯盟的管理員／共同管理員（不看網站管理員），給「以誰的身分續開」判斷用 */
export async function isLeagueAdminOf(leagueId, managerId) {
  const { data } = await repo.findMemberRole(leagueId, managerId)
  return Boolean(data && LEAGUE_ADMIN_ROLES.includes(data.role))
}

/** 這個聯盟已經被續開成哪一個聯盟？回傳 { league_id, name } 或 null；欄位還沒建回傳 { unavailable: true } */
export async function findRenewedLeague(oldLeagueId) {
  const { data, error } = await repo.findLeagueRenewedFrom(oldLeagueId)
  if (error) return isMissingSchema(error) ? { unavailable: true } : { error }
  return data ? { league_id: data.league_id, name: data.league_name } : null
}

/**
 * 能不能續開：回傳 { ok: true } 或 { ok: false, reason, status }
 *   reason：not-finished（還沒結束）、renewed（已經續開過）、unavailable（資料庫還沒更新）、closed（後台還沒開放續開；網站管理員不受限）、
 *   season-closed（最晚開始計分日的前 5 天起停止續開；網站管理員不受限，#507）
 */
export async function checkRenewable(oldLeagueId, { isSiteAdmin = false, today } = {}) {
  const { data: st } = await repo.findLeagueStatusRow(oldLeagueId)
  if (!st) return { ok: false, reason: 'not-found', status: 404, error: '找不到這個聯盟' }
  if (st.status !== 'finished') return { ok: false, reason: 'not-finished', status: 400, error: '這個聯盟還沒結束，賽季結束後才能續開' }
  const renewed = await findRenewedLeague(oldLeagueId)
  if (renewed?.unavailable) return { ok: false, reason: 'unavailable', status: 503, error: RENEW_SQL_HINT }
  if (renewed?.error) return { ok: false, reason: 'error', status: 500, error: '讀取失敗' }
  if (renewed) return { ok: false, reason: 'renewed', status: 409, error: '這個聯盟已經續開過了', renewed_to: renewed }
  if (!isSiteAdmin && !(await isRenewOpen())) return { ok: false, reason: 'closed', status: 403, error: '續開聯盟還沒開放，請等網站公告' }
  if (!isSiteAdmin) {
    // 日期截止（#507）：讀不到賽季日期時不放行、也不假裝已截止
    let cutoff
    try {
      ;({ cutoff } = await loadCreateCutoff({ today }))
    } catch (e) {
      console.error('讀取賽季日期失敗:', e)
      return { ok: false, reason: 'error', status: 500, error: '無法確認是否開放續開聯盟，請稍後再試' }
    }
    if (cutoff.closed) return { ok: false, reason: 'season-closed', status: 403, error: createClosedMessage(cutoff, '續開') }
  }
  return { ok: true }
}

/** 續開來源的完整資料：設定、積分權重、成員（建立續開表單、預填用） */
export async function loadRenewSource(oldLeagueId) {
  const [{ data: settings, error: sErr }, { data: members }, { data: weightRows }] = await Promise.all([
    repo.findAllLeagueSettings(oldLeagueId),
    repo.listMembersWithRole(oldLeagueId),
    repo.listCategoryWeights(oldLeagueId),
  ])
  if (sErr || !settings) return { error: '讀取聯盟設定失敗' }
  if (settings.roster_positions) settings.roster_positions = normalizeRosterPositions(settings.roster_positions)
  const categoryWeights = { batter: {}, pitcher: {} }
  for (const r of weightRows || []) {
    if (categoryWeights[r.category_type]) categoryWeights[r.category_type][r.category_name] = parseFloat(r.weight)
  }
  return { settings, members: members || [], categoryWeights }
}
