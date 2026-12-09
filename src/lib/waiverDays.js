// 聯盟設定「Waiver Players Time」（waiver_players_unfreeze_time，例如 "2 day(s)"、"0 days"、數字）→ 天數。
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
