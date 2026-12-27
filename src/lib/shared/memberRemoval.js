// 「移出成員」的後果說明：聯盟設定頁的確認視窗與使用教學共用，避免兩邊說法不同。
// 實際行為（資料庫函式 remove_league_member）：只刪除 league_members 的那一列（成員資格與在這個聯盟的暱稱、角色）。
//   · 畫面只在「選秀前、而且隊伍名單還沒鎖定」時才顯示移出鈕（league_settings 頁的 canRemoveMember）；
//     那個階段還沒有陣容、持有球員、選秀順位與對戰資料，所以沒有「隊伍與相關資料」可以刪。
//   · 他之前收到的邀請、加入申請與通知不會被清掉。
export const REMOVE_MEMBER_CONSEQUENCES = [
  '立刻把成員移出聯盟，他不能再查看這個聯盟',
  '只移除他的成員資格（選秀前還沒有陣容與對戰資料）',
]
export const REMOVE_MEMBER_REINVITE_NOTE = '如果再次受邀，這位成員可以重新加入聯盟。'

// ── 誰、什麼時候可以「移出成員」（畫面的 canRemoveMember 與伺服器 removeMember 共用同一份判斷，#468）──
// 只有「選秀前、而且隊伍名單還沒鎖定」才能移出別人；選秀後移出會留下沒有成員資格的陣容、持有球員、選秀與對戰資料。
// 自己退出不受這條限制（沿用原本規則：鎖定隊伍名單後不能退出）。
export const REMOVE_MEMBER_STATUS = 'pre-draft'
export const REMOVE_MEMBER_AFTER_DRAFT_ERROR = '選秀後不能移出成員（只有選秀前、隊伍名單未鎖定時才能移出）'

/** 畫面用：要不要顯示「移出成員」鈕 */
export function canRemoveMember({ leagueStatus, isFinalized }) {
  return leagueStatus === REMOVE_MEMBER_STATUS && !isFinalized
}

/**
 * 伺服器用：這次移除要不要被聯盟狀態擋下？回傳 null（放行）或 { status, error }。
 *   removingOther：移除的是別人（自己退出傳 false，不看聯盟狀態）
 *   leagueStatus：league_statuses.status；查不到（null／空）一律當作不是選秀前（寧可擋，不要誤放行）
 * 隊伍名單鎖定的檢查在資料庫函式 remove_league_member（持有聯盟鎖），這裡不重複。
 */
export function memberRemovalBlock({ removingOther, leagueStatus }) {
  if (!removingOther) return null
  if (leagueStatus === REMOVE_MEMBER_STATUS) return null
  return { status: 400, error: REMOVE_MEMBER_AFTER_DRAFT_ERROR }
}
