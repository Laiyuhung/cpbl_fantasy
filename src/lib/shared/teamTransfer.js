// 隊伍移轉（換經理人，#175）什麼時候不能做：選秀進行中（聯盟狀態 'drafting now'）一律不能移轉。（#477）
// 原因：移轉會改寫選秀順位上的玩家編號，但只取移轉用的鎖、沒有取選秀用的鎖；和自動選秀（draft-tick）同時發生時，
// 可能漏改或重複。選秀前、選秀後（開季前）、賽季中、季後賽都維持可以移轉。
//
// 三個入口都共用這份判斷（見 membership/service.js 的 assertTransferAllowed）：
//   · 管理員送出接手請求（createTransferRequest）
//   · 被請求的人接受請求（respondToMyTransferRequest accept）——請求可能在選秀前送出、選秀進行中才接受，所以接受時要重新檢查
//   · 網站管理員直接移轉（transferLeagueManager）
// 婉拒、取消請求不受影響。畫面（移轉入口、接手請求頁）用同一份判斷決定要不要停用按鈕與顯示原因。

export const TRANSFER_BLOCKED_STATUS = 'drafting now'
export const TRANSFER_DURING_DRAFT_ERROR = '選秀進行中不能移轉隊伍，請等選秀結束後再操作'
export const TRANSFER_ACCEPT_DURING_DRAFT_ERROR = '這個聯盟正在選秀，暫時不能接手隊伍，請等選秀結束後再試'
export const TRANSFER_STATUS_UNKNOWN_ERROR = '無法確認聯盟目前的狀態，暫時不能移轉隊伍，請稍後再試'

/**
 * 這次移轉要不要被聯盟狀態擋下？回傳 null（放行）或 { status, error }。
 *   leagueStatus：league_statuses.status
 *   forRecipient：true 表示是「被請求的人接受」，訊息改成接手者看得懂的說法
 *   strict：伺服器用 true——查不到狀態（null／空）一律擋（寧可擋，不要誤放行）；畫面用 false——狀態還沒載入時先不停用
 */
export function transferBlock({ leagueStatus, forRecipient = false, strict = true } = {}) {
  if (leagueStatus === TRANSFER_BLOCKED_STATUS) {
    return { status: 409, error: forRecipient ? TRANSFER_ACCEPT_DURING_DRAFT_ERROR : TRANSFER_DURING_DRAFT_ERROR }
  }
  if (strict && (typeof leagueStatus !== 'string' || !leagueStatus)) {
    return { status: 409, error: TRANSFER_STATUS_UNKNOWN_ERROR }
  }
  return null
}

/** 畫面用：要不要停用移轉入口；回傳原因文字或 null（狀態未載入時不停用，伺服器仍會擋） */
export function transferBlockedReason(leagueStatus, { forRecipient = false } = {}) {
  return transferBlock({ leagueStatus, forRecipient, strict: false })?.error || null
}
