// 通知種類的唯一清單（通知頁、偏好設定 API、說明頁都讀這裡；新增一種只要在這裡加一筆）。
//   id        資料表 notifications.kind／notification_prefs 欄位名
//   label     通知列表的篩選標籤
//   icon      列表圖示
//   pref      是否有個別的開關（notification_prefs 要有同名布林欄位）
//   prefLabel／prefDesc  設定頁的說明
//   guideDesc 教學頁的說明
export const NOTIFICATION_KINDS = [
  { id: 'trade', label: '交易', icon: '🔁', pref: true,
    prefLabel: '交易', prefDesc: '有人向你提案、對方接受／拒絕／撤回、審核結果、交易成立',
    guideDesc: '有人向你提案、對方接受或拒絕、審核結果（否決／自動取消）、交易成立。' },
  { id: 'waiver', label: 'Waiver', icon: '📝', pref: true,
    prefLabel: '我的 Waiver 結果', prefDesc: '你的 Waiver 申請成功或失敗（含原因）',
    guideDesc: '你的 Waiver 申請成功，或失敗（附原因：順位較低、本週新增已達上限、陣容超過上限…）。' },
  { id: 'move', label: '球員異動', icon: '👥', pref: true,
    prefLabel: '聯盟內其他人的異動', prefDesc: '別人 Add、Drop 球員、Waiver 取得球員、其他人之間的交易成立',
    guideDesc: '聯盟裡其他人 Add、Drop 球員、Waiver 取得球員，以及其他人之間的交易成立。' },
  { id: 'league', label: '聯盟', icon: '🏟️', pref: true,
    prefLabel: '聯盟管理', prefDesc: '加入申請與審核結果、續開聯盟的邀請',
    guideDesc: '加入申請（管理員收到）與審核結果（申請人收到）、續開聯盟的邀請。' },
  { id: 'draft', label: '選秀', icon: '🎯', pref: true,
    prefLabel: '選秀', prefDesc: '輪到你選秀、再 3 順位就輪到你（時間到自動選秀）、管理員調整選秀順位、手動登錄開始與完成',
    guideDesc: '輪到你選秀（含可以選的時間）、再 3 順位就輪到你的預告，管理員在選秀開始前調整選秀順位，以及手動登錄的聯盟開始登錄、登錄完成（放棄草稿時通知其他管理員）。' },
  { id: 'highlight', label: '球員表現', icon: '⚾', pref: true,
    prefLabel: '球員表現', prefDesc: '你持有的球員比賽中三振達 7 次（投手）或打出全壘打（打者），每場每人只通知一次',
    guideDesc: '你持有的球員比賽中三振達 7 次（投手）或打出全壘打（打者），每場每人只通知一次。' },
  { id: 'system', label: '系統', icon: '🔔', pref: false },
]

export const NOTIFICATION_KIND_IDS = NOTIFICATION_KINDS.map((k) => k.id)
/** 有個別開關的種類（notification_prefs 的布林欄位） */
export const PREF_KIND_IDS = NOTIFICATION_KINDS.filter((k) => k.pref).map((k) => k.id)
export const isNotificationKind = (kind) => NOTIFICATION_KIND_IDS.includes(kind)
export const kindIcon = (kind) => NOTIFICATION_KINDS.find((k) => k.id === kind)?.icon || '🔔'
