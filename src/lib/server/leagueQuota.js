import 'server-only'
// 建立聯盟額度（帳本版）。資料表與函式見 supabase/migrations/20261117_league_quota_ledger.sql。
// 只能在伺服器端使用：帳本表只開放 service role，前端金鑰讀寫不到。
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { friendlyError } from '@/lib/shared/apiError'

/** 目前剩餘額度。會先把尚未入帳的購買補進帳本。 */
export async function getQuotaBalance(managerId) {
  const { error: syncError } = await supabaseAdmin.rpc('sync_league_quota', { p_manager_id: managerId })
  if (syncError) return { error: friendlyError(syncError), status: 500 }

  const { data, error } = await supabaseAdmin
    .from('league_quota_balance')
    .select('balance')
    .eq('manager_id', managerId)
    .maybeSingle()
  if (error) return { error }
  return { balance: data?.balance ?? 0 }
}

/** 最近的增減紀錄（新到舊）。 */
export async function getQuotaHistory(managerId, limit = 20) {
  const { data, error } = await supabaseAdmin
    .from('league_quota_ledger')
    .select('id, delta, reason, league_id, note, created_at, created_by')
    .eq('manager_id', managerId)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error && error.code === '42703') {
    // created_by 欄位還沒建（尚未執行 20261230 SQL）：改用沒有操作者的查詢
    const retry = await supabaseAdmin
      .from('league_quota_ledger')
      .select('id, delta, reason, league_id, note, created_at')
      .eq('manager_id', managerId)
      .order('created_at', { ascending: false })
      .limit(limit)
    return { history: retry.data || [], error: retry.error }
  }
  const rows = data || []
  // 補上操作者名稱（只有管理員手動調整的紀錄有 created_by）
  const ids = [...new Set(rows.map((r) => r.created_by).filter(Boolean))]
  if (ids.length) {
    const { data: ms } = await supabaseAdmin.from('managers').select('manager_id, name').in('manager_id', ids)
    const nameBy = Object.fromEntries((ms || []).map((m) => [m.manager_id, m.name]))
    for (const r of rows) r.created_by_name = r.created_by ? (nameBy[r.created_by] || null) : null
  }
  return { history: rows, error }
}

/** 扣一點額度。成功回傳 { ledgerId }；餘額不足 ledgerId 為 null。 */
export async function consumeQuota(managerId) {
  const { data, error } = await supabaseAdmin.rpc('consume_league_quota', { p_manager_id: managerId })
  if (error) return { error }
  return { ledgerId: data || null }
}

/** 聯盟建立成功後，把那筆扣款綁到聯盟上（查帳用，失敗也不影響建立）。 */
export async function attachQuotaToLeague(ledgerId, leagueId) {
  const { error } = await supabaseAdmin.from('league_quota_ledger').update({ league_id: leagueId }).eq('id', ledgerId)
  if (error) console.warn('Failed to attach quota ledger to league:', error.message)
}

/** 建立失敗時退回額度。 */
export async function refundQuota(ledgerId, note) {
  const { error } = await supabaseAdmin.rpc('refund_league_quota', { p_ledger_id: ledgerId, p_note: note || null })
  if (error) console.error('Failed to refund quota:', error.message)
}

// ── 管理員手動調整 ───────────────────────────────────────────────
// 帳本的 reason 本來就預留了 'admin_adjust'（手動補發或扣回）；以下是後台「額度管理」頁用的函式。
export const MAX_QUOTA_ADJUST = 50 // 一次最多補發或扣回幾點（防止手誤）
export const QUOTA_REASON_LABEL = { purchase: '購買', create_league: '建立聯盟', refund: '建立失敗退回', admin_adjust: '管理員調整' }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v)

/** 驗證一次調整的內容；回傳 { error } 或 { delta, note } */
export function parseAdjustment({ delta, note }) {
  const n = typeof delta === 'string' && delta.trim() !== '' ? Number(delta) : delta
  if (!Number.isInteger(n) || n === 0) return { error: '請輸入不是 0 的整數（正數＝補發，負數＝扣回）' }
  if (Math.abs(n) > MAX_QUOTA_ADJUST) return { error: `一次最多調整 ${MAX_QUOTA_ADJUST} 點` }
  const text = typeof note === 'string' ? note.trim() : ''
  if (text.length > 100) return { error: '備註最多 100 字' }
  return { delta: n, note: text }
}

/**
 * 補發（正數）或扣回（負數）某位玩家的額度，寫成一筆 reason = 'admin_adjust' 的帳本紀錄。
 * 扣回不能讓餘額變成負數。回傳 { balance }（調整後的餘額）或 { error, status }。
 * 備註會註明是哪位管理員調整的（帳本沒有「操作者」欄位，記在備註裡）。
 */
export async function adjustQuota({ managerId, delta, note, adminName, adminId }) {
  const { data: mgr, error: mgrError } = await supabaseAdmin.from('managers').select('manager_id').eq('manager_id', managerId).maybeSingle()
  if (mgrError) return { error: friendlyError(mgrError), status: 500 }
  if (!mgr) return { error: '找不到這位玩家', status: 404 }

  const before = await getQuotaBalance(managerId)
  if (before.error) return { error: friendlyError(before.error), status: 500 }
  if (before.balance + delta < 0) return { error: `這位玩家目前只有 ${before.balance} 點額度，不能再扣 ${-delta} 點`, status: 400 }

  const row = {
    manager_id: managerId,
    delta,
    reason: 'admin_adjust',
    note: `管理員 ${adminName || ''} ${delta > 0 ? '補發' : '扣回'}：${note || '（未填備註）'}`.replace(/\s+/g, ' '),
  }
  // 記錄操作者（created_by 欄位要先執行 20261230 SQL；還沒建欄位時退回只寫備註）
  let { error } = await supabaseAdmin.from('league_quota_ledger').insert(adminId ? { ...row, created_by: adminId } : row)
  if (error && error.code === '42703') ({ error } = await supabaseAdmin.from('league_quota_ledger').insert(row))
  if (error) return { error: friendlyError(error), status: 500 }
  return { balance: before.balance + delta }
}

/**
 * 後台額度管理的玩家清單。
 *   q 有填：用名稱或 email 搜尋全部玩家（最多 limit 位）。
 *   q 沒填：只列出「有額度紀錄」的玩家（餘額高的在前）——全站玩家有上千位，不整張列出。
 * 每位附上：餘額、購買幾點、已用幾點（建立聯盟）、管理員調整合計。
 */
export async function listQuotaManagers({ q = '', limit = 50 } = {}) {
  const search = q.trim()
  let managers = []
  if (search) {
    const like = `%${search.replace(/[%,()]/g, ' ')}%`
    const { data, error } = await supabaseAdmin.from('managers').select('manager_id, name, email_address').or(`name.ilike.${like},email_address.ilike.${like}`).order('name', { ascending: true }).limit(limit)
    if (error) return { error }
    managers = data || []
  } else {
    const ids = new Set()
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabaseAdmin.from('league_quota_ledger').select('manager_id').order('created_at', { ascending: true }).range(from, from + 999)
      if (error) return { error }
      ;(data || []).forEach((r) => ids.add(r.manager_id))
      if (!data || data.length < 1000) break
    }
    const idList = [...ids]
    for (let i = 0; i < idList.length; i += 100) {
      const { data, error } = await supabaseAdmin.from('managers').select('manager_id, name, email_address').in('manager_id', idList.slice(i, i + 100))
      if (error) return { error }
      managers.push(...(data || []))
    }
  }
  const sums = new Map(managers.map((m) => [m.manager_id, { balance: 0, purchased: 0, used: 0, adjusted: 0 }]))
  const idList = managers.map((m) => m.manager_id)
  for (let i = 0; i < idList.length; i += 100) {
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabaseAdmin.from('league_quota_ledger').select('manager_id, delta, reason').in('manager_id', idList.slice(i, i + 100)).order('created_at', { ascending: true }).range(from, from + 999)
      if (error) return { error }
      for (const r of data || []) {
        const s = sums.get(r.manager_id); if (!s) continue
        s.balance += r.delta
        if (r.reason === 'purchase') s.purchased += r.delta
        else if (r.reason === 'create_league') s.used += -r.delta
        else if (r.reason === 'refund') s.used += -r.delta // 退回＝把已用的還回去
        else if (r.reason === 'admin_adjust') s.adjusted += r.delta
      }
      if (!data || data.length < 1000) break
    }
  }
  const rows = managers.map((m) => ({ manager_id: m.manager_id, name: m.name, email: m.email_address, ...sums.get(m.manager_id) }))
  rows.sort((a, b) => b.balance - a.balance || String(a.name).localeCompare(String(b.name), 'zh-Hant'))
  return { managers: rows }
}
