import { taiwanToday } from '@/lib/shared/taiwanDate'

// ═══ Waiver 相關的小工具（原本分散在 waiverDay.js、waiverDays.js、waiverStatus.js，函式名稱不變）═══

// ── 處理日：Waiver 球員的解凍日（off_waiver）已經是台灣時間「今天」或更早 → 當天 00:00 起系統就在處理申請，
// 不能再送出新的 Waiver 申請（要在解凍日之前申請）。
export function isWaiverClosed(offWaiver) {
  if (!offWaiver) return false
  const d = String(offWaiver).slice(0, 10) // 'YYYY-MM-DD' 或 ISO 字串的日期部分
  return d <= taiwanToday()
}

export const WAIVER_CLOSED_TEXT = '今天是這位球員的 Waiver 處理日，已不能再申請'

// ── 天數：聯盟設定「Waiver Players Time」（waiver_players_unfreeze_time，例如 "2 day(s)"、"0 days"、數字）→ 天數。
// 0 天 ＝ 沒有 Waiver：釋出的球員直接成為 FA（刪掉持有紀錄），新增進聯盟的球員也直接是 FA。
// 加／丟、單純釋出、後台新增球員三條路徑都用這一份，行為一致。
export const DEFAULT_WAIVER_DAYS = 2

export function parseWaiverDays(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.max(0, Math.floor(raw))
  if (typeof raw === 'string') {
    const m = raw.match(/(\d+)/)
    if (m) return parseInt(m[1], 10)
  }
  return DEFAULT_WAIVER_DAYS
}

// ── 申請結果：waiver_claims.status 的中文對照。資料庫存的值不變，只改畫面顯示。
//   Success                          成功
//   Fail (Low Priority)              失敗：順位低於其他玩家（同一位球員被順位較前的玩家搶走）
//   Fail (Roster Limit)              失敗：陣容超過上限（人數、Active 人數或洋將名額）
//   Fail (Weekly Add Limit)          失敗：已達每週 Add 上限
//   Fail (Player Not Owned)          失敗：要 Drop 的球員已不在你的陣容
//   Fail (Player Locked in Trade)    失敗：要 Drop 的球員正在交易中
//   Fail (Major on NA)               失敗：陣容有一軍球員放在 NA 格（當天所有申請都不成立）
//   Fail (Eliminated)                失敗：隊伍已被淘汰且聯盟鎖定淘汰隊伍（所有申請都不成立）
export const WAIVER_FAIL_REASONS = {
  'Low Priority': '順位低於其他玩家',
  'Roster Limit': '陣容超過上限',
  'Weekly Add Limit': '已達每週 Add 上限',
  'Player Not Owned': '要 Drop 的球員已不在陣容',
  'Player Locked in Trade': '要 Drop 的球員交易中',
  'Major on NA': '陣容有一軍球員放在 NA 格',
  'Eliminated': '隊伍已被淘汰，不能異動',
  'Expired': '已過處理日，未被處理',
}

export function waiverStatusText(status) {
  if (status === 'Success') return '成功'
  if (status === 'pending') return '處理中'
  const m = /^Fail \((.+)\)$/.exec(status || '')
  if (m) return `失敗：${WAIVER_FAIL_REASONS[m[1]] || m[1]}`
  return status ? `失敗：${status}` : '失敗'
}
