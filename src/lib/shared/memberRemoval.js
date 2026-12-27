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
