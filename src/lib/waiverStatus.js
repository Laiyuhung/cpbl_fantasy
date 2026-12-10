// Waiver 申請結果（waiver_claims.status）的中文對照。資料庫存的值不變，只改畫面顯示。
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
}

export function waiverStatusText(status) {
  if (status === 'Success') return '成功'
  if (status === 'pending') return '處理中'
  const m = /^Fail \((.+)\)$/.exec(status || '')
  if (m) return `失敗：${WAIVER_FAIL_REASONS[m[1]] || m[1]}`
  return status ? `失敗：${status}` : '失敗'
}
