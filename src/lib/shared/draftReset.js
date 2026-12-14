// 選秀被重置（逾 30 分鐘沒人選，排程 fn_reset_failed_drafts）之後的「需要重新設定選秀時間」判斷。
// 排程做的事：清掉籤表、live_draft_time 設 NULL、聯盟狀態改回 'pre-draft'，並寫一筆 league_draft_reset。
// 所以「需要重設」是資料本身的條件（#219）；不能再看 'pre-season'——league_status 這個 enum 沒有這個值，舊判斷永遠不成立。
// GET、POST 與聯盟頁面共用這一份，狀態字串只在這裡定義。
export const DRAFT_RESET_STATUS = 'pre-draft'

export function needsDraftReset({ status, liveDraftTime, hasResetRecord }) {
  return status === DRAFT_RESET_STATUS && !liveDraftTime && Boolean(hasResetRecord)
}
