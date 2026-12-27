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
// 只有「選秀前、而且隊伍名單還沒鎖定」才能移出別人，也才能自己退出；
// 選秀後不論是被移出或自己退出，都會留下沒有成員資格的陣容、持有球員、選秀與對戰資料（#468、#474）。
export const REMOVE_MEMBER_STATUS = 'pre-draft'
export const REMOVE_MEMBER_AFTER_DRAFT_ERROR = '選秀後不能移出成員（只有選秀前、隊伍名單未鎖定時才能移出）'
// 選秀後離開聯盟的唯一途徑是「隊伍移轉」：管理員／共同管理員在「管理權限」送出接手請求，接手者接受後才移轉（見教學 commissioner 章 transfer 段）
export const LEAVE_LEAGUE_AFTER_DRAFT_ERROR = '選秀後不能退出聯盟；如要離開，請聯絡聯盟管理員，由管理員將你的隊伍移轉給其他人'
// 畫面上取代「退出聯盟」按鈕的說明文字（選秀後、非管理員看到）
export const LEAVE_LEAGUE_AFTER_DRAFT_HINT = '選秀後不能退出聯盟。如要離開，請聯絡聯盟管理員，由管理員將你的隊伍移轉給其他人。'
export const LEAVE_LEAGUE_GUIDE_HREF = '/guide/commissioner#transfer'

/** 畫面用：要不要顯示「移出成員」鈕 */
export function canRemoveMember({ leagueStatus, isFinalized }) {
  return leagueStatus === REMOVE_MEMBER_STATUS && !isFinalized
}

/** 畫面用：要不要顯示「退出聯盟」鈕（和移出成員同一條規則；管理員的「刪除聯盟」鈕也沿用同一個條件） */
export function canLeaveLeague({ leagueStatus, isFinalized }) {
  return leagueStatus === REMOVE_MEMBER_STATUS && !isFinalized
}

/**
 * 畫面用：選秀後要不要在原本退出鈕的位置顯示「不能退出」的說明（只給一般成員與共同管理員；管理員沒有退出鈕、網站管理員不是成員）。
 * 聯盟狀態還沒載入（空字串）或隊伍名單已鎖定（頁面上本來就有「已鎖定」說明）時不顯示。
 */
export function showLeaveLeagueHint({ leagueStatus, isFinalized, role }) {
  if (!leagueStatus || isFinalized) return false
  if (role !== 'member' && role !== 'Co-Commissioner') return false
  return leagueStatus !== REMOVE_MEMBER_STATUS
}

/**
 * 伺服器用：這次移除要不要被聯盟狀態擋下？回傳 null（放行）或 { status, error }。
 *   removingOther：true＝移出別人；false＝自己退出（兩種情境訊息不同，規則相同：只有選秀前才行）
 *   leagueStatus：league_statuses.status；查不到（null／空）一律當作不是選秀前（寧可擋，不要誤放行）
 * 隊伍名單鎖定的檢查在資料庫函式 remove_league_member（持有聯盟鎖），這裡不重複。
 */
export function memberRemovalBlock({ removingOther, leagueStatus }) {
  if (leagueStatus === REMOVE_MEMBER_STATUS) return null
  return { status: 400, error: removingOther ? REMOVE_MEMBER_AFTER_DRAFT_ERROR : LEAVE_LEAGUE_AFTER_DRAFT_ERROR }
}
