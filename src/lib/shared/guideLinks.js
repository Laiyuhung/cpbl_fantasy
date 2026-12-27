// 各頁面的「？」教學連結：頁面 → 教學章節（slug）與段落（anchor）。
// 目標集中在這裡，頁面只寫 <GuideHelpLink topic="draft" />；
// tests/guide-links.test.mjs 會確認每個 slug、段落錨點都真的存在於教學資料，改章節或段落 id 時會失敗。
export const GUIDE_LINKS = {
  createLeague: { slug: 'create-league', anchor: 'fields', label: '建立聯盟的設定欄位' },
  editLeagueSettings: { slug: 'commissioner', anchor: 'edit-settings', label: '編輯聯盟設定：什麼時候能改' },
  leagueSettings: { slug: 'commissioner', anchor: 'members', label: '邀請、審核加入與移出成員' },
  draftRoom: { slug: 'draft', anchor: 'room', label: '選秀室怎麼用' },
  roster: { slug: 'roster', anchor: 'move', label: '怎麼移動球員、排先發' },
  players: { slug: 'waiver', anchor: 'add', label: '加入自由球員與 Waiver' },
  waiverClaims: { slug: 'waiver', anchor: 'manage', label: '管理你的 Waiver 申請' },
  matchups: { slug: 'matchups', anchor: 'weekly', label: '每週對戰與計分' },
  playoffBracket: { slug: 'playoffs', anchor: 'bracket', label: '季後賽對戰圖怎麼讀' },
  notifications: { slug: 'notifications', anchor: 'settings', label: '怎麼管理通知' },
}

/** 教學連結網址：/guide/<slug>#<anchor>；找不到這個主題回 null */
export function guideLinkHref(topic) {
  const t = GUIDE_LINKS[topic]
  return t ? `/guide/${t.slug}#${t.anchor}` : null
}

/** 網址的 #hash → 要捲動到的元素 id；沒有、空字串或格式不合回 null（純函式，給 ScrollToHash 用） */
export function hashTargetId(hash) {
  if (typeof hash !== 'string' || hash.length < 2 || hash[0] !== '#') return null
  let id = hash.slice(1)
  try { id = decodeURIComponent(id) } catch { return null }
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : null
}
