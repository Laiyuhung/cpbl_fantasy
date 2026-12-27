// 首頁的「第一次登入新手引導」：要不要顯示、顯示什麼。純函式，沒有 DOM／網路，方便直接測。
//
// onboardingSeen（伺服器從 managers.onboarding_seen_at 算出來）：
//   false → 這個帳號還沒看過；true → 看過了；null／undefined → 不知道（欄位還沒建、查詢失敗）
// 不知道時一律不顯示：寧可少顯示一次引導，也不要每次進首頁都擋人。

// 引導的四個步驟。guides 是這個步驟對應的教學章節（slug 對應 /guide/<slug>），
// tests/onboarding.test.mjs 會確認每個 slug 都真的存在於教學資料。
export const ONBOARDING_STEPS = [
  { key: 'league', title: '建立或加入聯盟', body: '用朋友傳來的邀請連結加入聯盟，或自己建立一個。', guides: [{ slug: 'join-league', label: '怎麼加入聯盟' }, { slug: 'create-league', label: '怎麼建立聯盟' }] },
  { key: 'draft', title: '參加選秀', body: '輪到你時要在時限內選球員，時間到系統會自動幫你選。', guides: [{ slug: 'draft', label: '選秀怎麼進行' }] },
  { key: 'roster', title: '排好先發陣容', body: '每天到「陣容」頁調整先發；比賽開打後，該球員就鎖定、不能再移動。', guides: [{ slug: 'roster', label: '怎麼排陣容' }] },
  { key: 'matchup', title: '看每週對戰', body: '每週和另一位玩家對戰，比分和戰績在「對戰」頁查看。', guides: [{ slug: 'matchups', label: '對戰與計分' }] },
]

/**
 * @param {{ isGuest?: boolean, onboardingSeen?: boolean | null, leagueCount?: number }} input
 * @returns {{ show: boolean, steps: typeof ONBOARDING_STEPS, joined: boolean }}
 *   joined：已經在聯盟裡（例如被邀請進來的）→ 引導略過第一步「建立或加入聯盟」
 */
export function onboardingPlan({ isGuest = false, onboardingSeen = null, leagueCount = 0 } = {}) {
  const show = !isGuest && onboardingSeen === false
  const joined = Number(leagueCount) > 0
  const steps = joined ? ONBOARDING_STEPS.filter((s) => s.key !== 'league') : ONBOARDING_STEPS
  return { show, steps, joined }
}

// 教學連結：有指定章節就連到章節，否則連到教學首頁
export function guideHref(guideSlug) {
  return guideSlug ? `/guide/${guideSlug}` : '/guide'
}
