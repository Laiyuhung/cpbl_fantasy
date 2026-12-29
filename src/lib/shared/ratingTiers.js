import { TIERS, PROVISIONAL_TIER, RATING_DEFAULTS, tierOf } from './rating.js'

// 玩家等級的外觀（issue #484 PR 6）：顏色與圖示都綁「等級 key」，不綁分數，
// 所以之後依實際分布調整 rating.js 的 TIERS 分數段時，這裡不用動。
// 判定等級一律用 rating.js 的 tierOf，這個檔只負責「這個等級長什麼樣子」。
//
// 不只靠顏色（色盲與深色模式友善）：每個等級有不同形狀的圖示與中文名稱。
//   青銅＝圓形、白銀＝盾牌、黃金＝星形、白金＝六角形、鑽石＝菱形、定位中＝虛線圓。
// 顏色用 Tailwind 色票（淺色與深色各一組，文字與背景對比至少 4.5:1，tests/rating-tiers.test.mjs 用腳本實際計算）。
// 類別字串必須完整寫在這裡（不能組字串），Tailwind 才掃得到。

export const PROVISIONAL_KEY = PROVISIONAL_TIER.key

/** 等級 key → 外觀。badge 是膠囊（文字加底色加邊框），icon 是圖示本身的顏色（與 badge 文字同色，不靠顏色以外的資訊時仍要夠清楚） */
export const TIER_STYLES = Object.freeze({
  bronze: Object.freeze({
    shape: 'circle',
    badge: 'bg-orange-100 text-orange-900 border-orange-300 dark:bg-orange-950 dark:text-orange-200 dark:border-orange-700',
  }),
  silver: Object.freeze({
    shape: 'shield',
    badge: 'bg-slate-100 text-slate-700 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-500',
  }),
  gold: Object.freeze({
    shape: 'star',
    badge: 'bg-yellow-100 text-yellow-900 border-yellow-400 dark:bg-yellow-950 dark:text-yellow-200 dark:border-yellow-600',
  }),
  platinum: Object.freeze({
    shape: 'hexagon',
    badge: 'bg-teal-100 text-teal-900 border-teal-400 dark:bg-teal-950 dark:text-teal-200 dark:border-teal-600',
  }),
  diamond: Object.freeze({
    shape: 'diamond',
    badge: 'bg-sky-100 text-sky-900 border-sky-400 dark:bg-sky-950 dark:text-sky-200 dark:border-sky-500',
  }),
  [PROVISIONAL_KEY]: Object.freeze({
    shape: 'dashed',
    // 沒有底色（透明）、虛線外框；文字顏色要在淺色與深色的頁面底色上都夠清楚
    badge: 'bg-transparent text-slate-600 border-dashed border-slate-400 dark:text-slate-300 dark:border-slate-500',
  }),
})

/** 圖示形狀（24×24 的 SVG path，填滿 currentColor；dashed 是描邊的虛線圓）。每個等級形狀都不同。 */
export const TIER_SHAPES = Object.freeze({
  circle: 'M12 4a8 8 0 100 16 8 8 0 000-16z',
  shield: 'M12 2.5l7.5 3v5.5c0 4.7-3.2 8.6-7.5 10.5-4.3-1.9-7.5-5.8-7.5-10.5V5.5l7.5-3z',
  star: 'M12 2.5l2.9 6.1 6.6.9-4.8 4.6 1.2 6.6L12 17.5l-5.9 3.2 1.2-6.6L2.5 9.5l6.6-.9L12 2.5z',
  hexagon: 'M12 2.5l8 4.5v10l-8 4.5-8-4.5V7l8-4.5z',
  diamond: 'M12 2l9 8-9 12-9-12 9-8z',
  dashed: 'M12 4a8 8 0 100 16 8 8 0 000-16z',
})

/** 全部等級（由低到高）：定位中放最前面，之後是 rating.js 的 TIERS。給說明與圖鑑用 */
export const TIER_ORDER = Object.freeze([PROVISIONAL_KEY, ...TIERS.map((t) => t.key)])

/** 等級 key → { key, name, order, style }；認不得的 key 回傳定位中的外觀 */
export function tierMeta(key) {
  const tier = TIERS.find((t) => t.key === key) || PROVISIONAL_TIER
  return { key: tier.key, name: tier.name, order: tier.order, style: TIER_STYLES[tier.key] }
}

/** 戰績分與場數 → 等級 key（'provisional' 或 TIERS 的 key）。判定在 rating.js */
export function tierKeyOf(rating, games, opts) {
  return tierOf(rating, games, opts).key
}

/** 定位期的場數門檻（前 N 場）與顯示用文字，例如「定位中 3/10」 */
export const PROVISIONAL_GAMES = RATING_DEFAULTS.provisionalGames
export function provisionalProgressText(games) {
  const n = Math.max(0, Math.min(PROVISIONAL_GAMES, Math.trunc(Number(games) || 0)))
  return `定位中 ${n}/${PROVISIONAL_GAMES}`
}

/**
 * 等級說明（空狀態與「等級說明」用）：由 TIERS 常數產生，不寫死數字。
 * 回傳由低到高的 [{ key, name, range }]，range 例如「未滿 450」「450 以上、未滿 550」「750 以上」。
 */
export function tierRangeRows(tiers = TIERS) {
  const rows = tiers.map((t, i) => {
    const next = tiers[i + 1]
    const lo = Number.isFinite(t.min) ? t.min : null
    const hi = next ? next.min : null
    let range
    if (lo === null && hi !== null) range = `未滿 ${hi}`
    else if (lo !== null && hi !== null) range = `${lo} 以上、未滿 ${hi}`
    else if (lo !== null) range = `${lo} 以上`
    else range = '全部'
    return { key: t.key, name: t.name, range }
  })
  return rows
}

/** 最近一個結算日的變動：{ text, tone }。null＝沒有結算過；tone 對應 DELTA_TONE_CLASSES */
export function deltaDisplay(delta) {
  if (delta === null || delta === undefined || !Number.isFinite(Number(delta))) return { text: '—', tone: 'none', arrow: '' }
  const x = Number(delta)
  const d = Math.sign(x) * Math.round(Math.abs(x) * 10) / 10 // 對稱四捨五入（−4.25 與 +4.25 顯示同樣大小，不因為 Math.round 偏向正無限大而差 0.1）
  if (d > 0) return { text: `+${d.toFixed(1)}`, tone: 'up', arrow: '▲' }
  if (d < 0) return { text: `−${Math.abs(d).toFixed(1)}`, tone: 'down', arrow: '▼' }
  return { text: '±0', tone: 'flat', arrow: '' }
}

export const DELTA_TONE_CLASSES = Object.freeze({
  up: 'text-emerald-800 dark:text-emerald-300', // 淺色用 800：700 在網站的米色底上只有 4.3～4.5:1
  down: 'text-rose-700 dark:text-rose-300',
  flat: 'text-slate-600 dark:text-slate-300',
  none: 'text-slate-600 dark:text-slate-400',
})

// ── 對比計算（給測試用，也可用在其他需要檢查色票的地方）──────────────────────────
// Tailwind 預設色票裡，這個檔案用到的顏色（v3／v4 的 hex 近似值；v4 是 oklch，但視覺等同）。
export const TAILWIND_HEX = Object.freeze({
  white: '#ffffff',
  'slate-50': '#f8fafc', 'slate-100': '#f1f5f9', 'slate-300': '#cbd5e1', 'slate-400': '#94a3b8', 'slate-500': '#64748b',
  'slate-600': '#475569', 'slate-700': '#334155', 'slate-800': '#1e293b', 'slate-900': '#0f172a', 'slate-950': '#020617', 'slate-200': '#e2e8f0',
  'orange-100': '#ffedd5', 'orange-300': '#fdba74', 'orange-900': '#7c2d12', 'orange-950': '#431407', 'orange-200': '#fed7aa', 'orange-700': '#c2410c',
  'yellow-100': '#fef9c3', 'yellow-400': '#facc15', 'yellow-900': '#713f12', 'yellow-950': '#422006', 'yellow-200': '#fef08a', 'yellow-600': '#ca8a04',
  'teal-100': '#ccfbf1', 'teal-400': '#2dd4bf', 'teal-900': '#134e4a', 'teal-950': '#042f2e', 'teal-200': '#99f6e4', 'teal-600': '#0d9488',
  'sky-100': '#e0f2fe', 'sky-400': '#38bdf8', 'sky-900': '#0c4a6e', 'sky-950': '#082f49', 'sky-200': '#bae6fd', 'sky-500': '#0ea5e9',
  'emerald-700': '#047857', 'emerald-800': '#065f46', 'emerald-300': '#6ee7b7',
  'rose-700': '#be123c', 'rose-300': '#fda4af',
  'site-page': '#f1e8d5', // 淺色模式的網頁底色（globals.css 的 --background）；不是 Tailwind 色票，登記在這裡讓 hexFor 找得到
})

// 淺色模式下，網站把 Tailwind 的一部分色票換成米色（src/app/globals.css「淺色模式配色：米色」）：
//   · slate 50～300 換成米色（文字與背景用到都一樣，因為換的是色票變數）；
//   · bg-white（背景的純白）換成奶油白（text-white 的文字白不變）；slate 400 以後不動。
// 這些值要與 globals.css 一致，tests/rating-tiers.test.mjs 會直接讀 globals.css 比對，不一致測試就失敗。
export const SITE_LIGHT_OVERRIDES = Object.freeze({
  'slate-50': '#f6efe0', 'slate-100': '#eee3cc', 'slate-200': '#e3d4b3', 'slate-300': '#cfbb90',
})
export const SITE_LIGHT_BG_WHITE = '#f9f4e7'

/** 頁面底色（透明底色的元件會落在這些顏色上）：淺色是網站的奶油白、米色與頁面底色，深色是深藍灰。token 要用 hexFor 轉成色值 */
export const SURFACE_HEX = Object.freeze({ light: ['white', 'slate-50', 'slate-100', 'site-page'], dark: ['slate-900', 'slate-950'] })

/**
 * 色票 → 色值，已套用網站在該模式下的覆寫（淺色模式的米色）。role 是 'bg' 或 'text'（只有 bg-white 會被換成奶油白）。
 * 色票不在登記表時丟錯（避免新增顏色卻忘了登記）。
 */
export function hexFor(token, mode = 'light', role = 'bg') {
  if (mode === 'light') {
    if (role === 'bg' && token === 'white') return SITE_LIGHT_BG_WHITE
    if (SITE_LIGHT_OVERRIDES[token]) return SITE_LIGHT_OVERRIDES[token]
  }
  const hex = TAILWIND_HEX[token]
  if (!hex) throw new Error(`色票 ${token} 不在 TAILWIND_HEX，請登記後再用`)
  return hex
}

const toRgb = (hex) => {
  const h = hex.replace('#', '')
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
}
const channel = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
export const luminance = (hex) => {
  const [r, g, b] = toRgb(hex).map(channel)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
/** WCAG 對比值（1～21） */
export function contrastRatio(hexA, hexB) {
  const [hi, lo] = [luminance(hexA), luminance(hexB)].sort((a, b) => b - a)
  return (hi + 0.05) / (lo + 0.05)
}

/** 把一串 Tailwind 類別拆成 { light: { bg, text, border }, dark: { bg, text, border } }（只認 bg-、text-、border-色票，沒有的是 undefined） */
export function colorTokens(classString) {
  const out = { light: {}, dark: {} }
  for (const part of String(classString).split(/\s+/)) {
    const m = /^(dark:)?(bg|text|border)-([a-z]+-\d+|white|transparent)$/.exec(part)
    if (!m) continue
    out[m[1] ? 'dark' : 'light'][m[2]] = m[3]
  }
  return out
}

/**
 * 一串 Tailwind 類別在某個模式下，文字對背景的對比值（取最差的情況）。背景是 transparent 或沒寫時，用該模式所有頁面底色算，取最小。
 * 深色模式沒寫 dark: 的 text／bg 時沿用淺色的值。色票不在 TAILWIND_HEX 時丟錯（避免新增顏色卻忘了登記）。
 * 回傳 { text, bg, ratio }。
 */
export function classContrast(classString, mode) {
  const all = colorTokens(classString)
  const text = all[mode].text || all.light.text
  const bg = all[mode].bg || all.light.bg
  const bgs = !bg || bg === 'transparent' ? SURFACE_HEX[mode] : [bg] // 沒寫背景色＝透明，落在頁面底色上
  let worst = Infinity
  for (const b of bgs) worst = Math.min(worst, contrastRatio(hexFor(text, mode, 'text'), hexFor(b, mode, 'bg')))
  return { text, bg, ratio: worst }
}

/** 某等級的徽章在某個模式下的文字對比 */
export const badgeContrast = (tierKey, mode) => classContrast(TIER_STYLES[tierKey].badge, mode)
