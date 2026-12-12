// 聯盟成員的角色名稱。資料庫存的是英文（Commissioner / Co-Commissioner / member），
// 畫面上一律用這裡的中文叫法，避免各頁各寫各的。
//
//   Commissioner    → 管理員     聯盟建立者，擁有全部權限，無法被更改
//   Co-Commissioner → 共同管理員 協助管理聯盟設定
//   member          → 玩家

export const ROLE_LABELS = {
  'Commissioner': '管理員',
  'Co-Commissioner': '共同管理員',
  'member': '玩家',
  'site-admin': '網站管理員（非成員）', // 不是聯盟成員、但以網站管理員身分檢視
}

export const ROLE_DESCRIPTIONS = {
  'Commissioner': '聯盟建立者，擁有全部權限（無法被更改）',
  'Co-Commissioner': '協助管理聯盟設定的管理員',
  'member': '一般玩家',
}

/** 成員清單的顯示順序：管理員 → 共同管理員 → 玩家 */
export const ROLE_ORDER = { 'Commissioner': 0, 'Co-Commissioner': 1, 'member': 2 }

/** 角色徽章配色（深色／淺色）；用在小標籤上 */
export const ROLE_BADGE_CLASSES = {
  'Commissioner': 'bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/40',
  'Co-Commissioner': 'bg-sky-100 text-sky-800 border-sky-300 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/40',
  'member': 'bg-slate-100 text-slate-600 border-slate-300 dark:bg-slate-700/40 dark:text-slate-300 dark:border-slate-600',
}

export function getRoleLabel(role) {
  return ROLE_LABELS[role] || ROLE_LABELS.member
}

export function isLeagueAdminRole(role) {
  return role === 'Commissioner' || role === 'Co-Commissioner'
}
