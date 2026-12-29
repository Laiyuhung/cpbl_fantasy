// 使用教學的章節 slug 清單（只有 slug，沒有內容）。
// 為什麼獨立一個檔案：next.config.mjs 要用它擋掉「不存在的章節」（見 next.config.mjs 的 rewrites），
// 而 guideContent*.js 用了 '@/…' 別名、內容又大，不能也不適合在 next.config 裡 import。
// 與 GUIDE_CHAPTERS 的 slug 是否一致由 tests/guide-deploy-safe.test.mjs 檢查（章節增減時測試會失敗並提醒更新這裡）。
export const GUIDE_SLUGS = [
  'account',
  'glossary',
  'join-league',
  'create-league',
  'draft',
  'roster',
  'waiver',
  'trades',
  'matchups',
  'standings',
  'playoffs',
  'history',
  'notifications',
  'faq',
  'commissioner',
  'rating',
]
