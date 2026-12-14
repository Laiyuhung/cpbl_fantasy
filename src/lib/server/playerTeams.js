import 'server-only'
// 球員「某一天」所屬的球隊。
//   · 資料來源：player_team_history（每段期間一列，end_date 空白 = 目前這段，含起訖日）。
//   · player_list.team 永遠是「台灣今天」的球隊；轉隊有預約生效日（未來）時，要到了那天才會換。
//     所以所有「看某一天」的顯示（每日數據、陣容、賽程、未上場…）都要用這裡的函式，不要直接拿 player_list.team 對日期。
//   · 沒有轉隊紀錄的球員（絕大多數）沒有任何額外查詢成本：只撈「轉過隊的人」的紀錄，其他人退回 player_list.team。
import supabaseAdmin from '@/lib/server/supabaseAdmin'
import { taiwanDateOfMs } from '../shared/taiwanDate.js'

const TTL_MS = 30 * 1000
const APPLY_RETRY_MS = 30 * 1000 // 失敗時 30 秒後再試
let historyCache = null // { at, map }
let applyAt = 0 // 上一次嘗試的時間（只用在失敗後的重試間隔）
let appliedDate = null // 最近一次成功執行的台灣日期

/** 某位球員在 date 那天所屬的球隊：依轉隊紀錄（含起訖日），沒有紀錄就用 fallbackTeam。 */
export function pickTeamOn(historyRows, date, fallbackTeam) {
  if (!historyRows || historyRows.length === 0 || !date) return fallbackTeam
  // 那天（含）以前最近的一段：還在期間內 → 那隊；已結束（之後被釋出、還沒簽新隊）→ 自由球員（null）；完全沒有更早的紀錄才用 fallback
  const latest = historyRows
    .filter((h) => h.start_date <= date)
    .sort((a, b) => (a.start_date < b.start_date ? 1 : -1))[0]
  if (!latest) return fallbackTeam
  return !latest.end_date || latest.end_date >= date ? latest.team : null
}

/** 台灣時間「今天」（YYYY-MM-DD）。 */
export function taiwanToday() {
  return taiwanDateOfMs(Date.now())
}

/**
 * 把已經到生效日的轉隊反映到 player_list.team。資料庫每天台灣 00:05 會自動做（pg_cron），讀取路徑已不再呼叫（#114）；
 * 這個函式留給需要手動／明確觸發的地方用。每個台灣日期、每個執行個體只成功呼叫一次就夠了
 * （立即生效的轉隊／釋出由 record_player_transfer 當場處理，不靠這裡）。失敗（例如還沒建函式）不影響頁面，30 秒後再試。
 */
export async function applyDueTransfers() {
  const today = taiwanToday()
  if (appliedDate === today) return
  if (Date.now() - applyAt < APPLY_RETRY_MS) return
  applyAt = Date.now()
  try {
    const { error } = await supabaseAdmin.rpc('apply_due_player_transfers')
    if (error) throw error
    appliedDate = today
    historyCache = null
  } catch (e) {
    console.error('[playerTeams] apply_due_player_transfers 失敗：', e?.message || e)
  }
}

/**
 * 轉過隊的球員的紀錄：Map(player_id → rows)。沒轉過隊的球員不在裡面（呼叫 teamOn 會退回 player_list.team）。
 * 只撈「不是單純初始那一列」的人：有結束日的、或起始日在 2000-01-01 之後的。
 */
export async function getTeamHistory() {
  // #114：讀取路徑不再觸發寫入型 RPC；到期的轉隊由 pg_cron（每天台灣 00:05，apply_due_player_transfers）套用。
  if (historyCache && Date.now() - historyCache.at < TTL_MS) return historyCache.map
  const { data, error } = await supabaseAdmin
    .from('player_team_history')
    .select('player_id, team, start_date, end_date')
    .or('end_date.not.is.null,start_date.gt.2000-01-01')
  if (error) {
    // 還沒建表：全部退回 player_list.team
    return new Map()
  }
  const ids = [...new Set((data || []).map((r) => r.player_id))]
  // 只有「轉過隊的人」才需要完整紀錄（含他們目前這一段，哪怕那段是初始日）
  let rows = data || []
  if (ids.length > 0) {
    const { data: full } = await supabaseAdmin
      .from('player_team_history')
      .select('player_id, team, start_date, end_date')
      .in('player_id', ids)
    rows = full || rows
  }
  const map = new Map()
  for (const r of rows) {
    if (!map.has(r.player_id)) map.set(r.player_id, [])
    map.get(r.player_id).push(r)
  }
  historyCache = { at: Date.now(), map }
  return map
}

/** history（getTeamHistory 的結果）裡，某位球員 date 那天的球隊。 */
export function teamOn(history, playerId, date, fallbackTeam) {
  return pickTeamOn(history?.get(playerId), date, fallbackTeam)
}

/**
 * 球員的「球隊區段」：[{ team, from, to }]（from／to 含，null 表示沒有限制），依時間排序。
 * 用來查「這位球員自己的」賽程：每一段只看那段期間那支球隊的比賽。沒有紀錄就是 fallbackTeam 一段。
 */
export function teamSegments(history, playerId, fallbackTeam) {
  const rows = history?.get(playerId)
  if (!rows || rows.length === 0) return fallbackTeam ? [{ team: fallbackTeam, from: null, to: null }] : []
  return [...rows]
    .sort((a, b) => (a.start_date < b.start_date ? -1 : 1))
    .map((r) => ({ team: r.team, from: r.start_date <= '2000-01-01' ? null : r.start_date, to: r.end_date || null }))
}

/** 清掉快取（轉隊後馬上呼叫，讓同一個伺服器實例立刻看到新資料）。 */
export function invalidateTeamHistory() {
  historyCache = null
  applyAt = 0
  appliedDate = null
}
