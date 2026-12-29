import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { TIERS, PROVISIONAL_TIER, tierOf } from '../src/lib/shared/rating.js'
import {
  TIER_STYLES, TIER_SHAPES, TIER_ORDER, PROVISIONAL_KEY, PROVISIONAL_GAMES, TAILWIND_HEX, DELTA_TONE_CLASSES,
  tierMeta, tierKeyOf, provisionalProgressText, tierRangeRows, deltaDisplay,
  contrastRatio, colorTokens, badgeContrast, classContrast, SURFACE_HEX,
} from '../src/lib/shared/ratingTiers.js'

// 等級的外觀（#484 PR 6）：顏色與圖示綁等級 key；判定一律用 rating.js 的 tierOf。

test('等級 key 與 rating.js 的 TIERS 一一對應，每個等級（含定位中）都有外觀與圖示', () => {
  assert.deepEqual(TIER_ORDER, [PROVISIONAL_KEY, ...TIERS.map((t) => t.key)])
  assert.deepEqual(TIERS.map((t) => t.name), ['青銅', '白銀', '黃金', '白金', '鑽石'])
  for (const key of TIER_ORDER) {
    assert.ok(TIER_STYLES[key], `${key} 沒有外觀`)
    assert.ok(TIER_SHAPES[TIER_STYLES[key].shape], `${key} 的圖示形狀不存在`)
    assert.equal(tierMeta(key).key, key)
  }
  assert.equal(tierMeta('provisional').name, PROVISIONAL_TIER.name)
  assert.equal(tierMeta('不存在的等級').key, PROVISIONAL_KEY) // 認不得的 key 回傳定位中
})

test('不只靠顏色：每個等級的圖示形狀都不同，名稱是中文', () => {
  const shapes = TIER_ORDER.map((k) => TIER_STYLES[k].shape)
  assert.equal(new Set(shapes).size, shapes.length, `形狀重複：${shapes.join(',')}`)
  // 實心圖示的 path 都不同；定位中與青銅共用圓的輪廓，但定位中是描邊的虛線（元件用 strokeDasharray 畫），不是實心
  const filled = TIER_ORDER.filter((k) => TIER_STYLES[k].shape !== 'dashed')
  assert.equal(new Set(filled.map((k) => TIER_SHAPES[TIER_STYLES[k].shape])).size, filled.length, '實心圖示的 path 重複')
  assert.match(readFileSync(new URL('../src/components/rating/TierBadge.js', import.meta.url), 'utf8'), /strokeDasharray/)
  for (const key of TIER_ORDER) assert.match(tierMeta(key).name, /[一-龥]/)
  // 等級對應固定下來：青銅圓、白銀盾、黃金星、白金六角、鑽石菱形、定位中虛線圓
  assert.deepEqual(
    Object.fromEntries(TIER_ORDER.map((k) => [k, TIER_STYLES[k].shape])),
    { provisional: 'dashed', bronze: 'circle', silver: 'shield', gold: 'star', platinum: 'hexagon', diamond: 'diamond' },
  )
})

test('顏色方向：青銅橘銅、白銀灰、黃金黃、白金青綠、鑽石亮藍；定位中是透明底＋虛線外框', () => {
  const family = (key) => /text-([a-z]+)-\d+/.exec(TIER_STYLES[key].badge)[1]
  assert.deepEqual(
    Object.fromEntries(TIER_ORDER.map((k) => [k, family(k)])),
    { provisional: 'slate', bronze: 'orange', silver: 'slate', gold: 'yellow', platinum: 'teal', diamond: 'sky' },
  )
  assert.match(TIER_STYLES[PROVISIONAL_KEY].badge, /bg-transparent/)
  assert.match(TIER_STYLES[PROVISIONAL_KEY].badge, /border-dashed/)
  for (const key of TIERS.map((t) => t.key)) assert.doesNotMatch(TIER_STYLES[key].badge, /border-dashed/)
})

test('對比：淺色與深色，每個等級的文字對背景至少 4.5:1（WCAG AA）', () => {
  for (const key of TIER_ORDER) {
    for (const mode of ['light', 'dark']) {
      const { ratio, text, bg } = badgeContrast(key, mode)
      assert.ok(ratio >= 4.5, `${key}／${mode}：${text} 對 ${bg} 只有 ${ratio.toFixed(2)}:1`)
    }
  }
})

test('對比：變動數字的顏色在淺色與深色頁面底色上都夠清楚（≥ 4.5:1）', () => {
  for (const [tone, cls] of Object.entries(DELTA_TONE_CLASSES)) {
    const t = colorTokens(cls)
    for (const mode of ['light', 'dark']) {
      const text = t[mode].text || t.light.text
      for (const surface of SURFACE_HEX[mode]) {
        const ratio = contrastRatio(TAILWIND_HEX[text], TAILWIND_HEX[surface])
        assert.ok(ratio >= 4.5, `${tone}／${mode}：${text} 對 ${surface} 只有 ${ratio.toFixed(2)}:1`)
      }
    }
  }
})

test('對比計算本身正確：黑白 21:1、同色 1:1；色票沒登記會丟錯', () => {
  assert.equal(Math.round(contrastRatio('#000000', '#ffffff')), 21)
  assert.equal(contrastRatio('#336699', '#336699'), 1)
  assert.ok(contrastRatio('#ffffff', '#facc15') < 2) // 白字配黃底：不及格的例子，確認計算會抓到
  assert.throws(() => classContrast('bg-fuchsia-100 text-fuchsia-900', 'light'), /不在 TAILWIND_HEX/)
  assert.ok(classContrast('bg-yellow-100 text-yellow-400', 'light').ratio < 4.5) // 低對比的例子會被算出來
})

test('colorTokens：拆出淺色與深色的 bg／text／border', () => {
  const t = colorTokens('bg-sky-100 text-sky-900 border-sky-400 dark:bg-sky-950 dark:text-sky-200 dark:border-sky-500 font-bold')
  assert.deepEqual(t.light, { bg: 'sky-100', text: 'sky-900', border: 'sky-400' })
  assert.deepEqual(t.dark, { bg: 'sky-950', text: 'sky-200', border: 'sky-500' })
})

test('tierKeyOf：判定交給 rating.js 的 tierOf；定位期（未滿 10 場）一律定位中', () => {
  assert.equal(PROVISIONAL_GAMES, 10)
  assert.equal(tierKeyOf(449.99, 10), 'bronze')
  assert.equal(tierKeyOf(450, 10), 'silver')
  assert.equal(tierKeyOf(550, 10), 'gold')
  assert.equal(tierKeyOf(650, 10), 'platinum')
  assert.equal(tierKeyOf(750, 10), 'diamond')
  assert.equal(tierKeyOf(900, 9), 'provisional')
  assert.equal(tierKeyOf(300, 0), 'provisional')
  for (const [rating, games] of [[100, 30], [500, 12], [699, 40], [760, 10], [760, 3]]) {
    assert.equal(tierKeyOf(rating, games), tierOf(rating, games).key)
  }
})

test('provisionalProgressText：定位中 n/10，場數夾在 0～10', () => {
  assert.equal(provisionalProgressText(0), '定位中 0/10')
  assert.equal(provisionalProgressText(3), '定位中 3/10')
  assert.equal(provisionalProgressText(99), '定位中 10/10')
  assert.equal(provisionalProgressText(-4), '定位中 0/10')
  assert.equal(provisionalProgressText(undefined), '定位中 0/10')
})

test('tierRangeRows：由 TIERS 常數產生，不寫死數字；換分數段文字跟著變', () => {
  assert.deepEqual(tierRangeRows().map((r) => r.range), ['未滿 450', '450 以上、未滿 550', '550 以上、未滿 650', '650 以上、未滿 750', '750 以上'])
  assert.deepEqual(tierRangeRows().map((r) => r.name), ['青銅', '白銀', '黃金', '白金', '鑽石'])
  const custom = [
    { key: 'bronze', name: '青銅', min: -Infinity }, { key: 'silver', name: '白銀', min: 480 }, { key: 'gold', name: '黃金', min: 540 },
  ]
  assert.deepEqual(tierRangeRows(custom).map((r) => r.range), ['未滿 480', '480 以上、未滿 540', '540 以上'])
})

test('deltaDisplay：上升、下降、持平、沒有結算過', () => {
  assert.deepEqual(deltaDisplay(8.7), { text: '+8.7', tone: 'up', arrow: '▲' })
  assert.deepEqual(deltaDisplay(-16.52), { text: '−16.5', tone: 'down', arrow: '▼' })
  assert.deepEqual(deltaDisplay(4.25), { text: '+4.3', tone: 'up', arrow: '▲' }) // 正負對稱：同樣大小的升降顯示同樣的數字
  assert.deepEqual(deltaDisplay(-4.25), { text: '−4.3', tone: 'down', arrow: '▼' })
  assert.deepEqual(deltaDisplay(0), { text: '±0', tone: 'flat', arrow: '' })
  assert.deepEqual(deltaDisplay(0.04), { text: '±0', tone: 'flat', arrow: '' }) // 四捨五入到 0.1 之後是 0
  assert.deepEqual(deltaDisplay(null), { text: '—', tone: 'none', arrow: '' })
  assert.deepEqual(deltaDisplay(undefined), { text: '—', tone: 'none', arrow: '' })
  assert.deepEqual(deltaDisplay('abc'), { text: '—', tone: 'none', arrow: '' })
})

test('元件接線：TierBadge 用 tierMeta 的外觀、有 aria-label 與 title；RatingPanel 的等級說明由 TIERS 產生', () => {
  const badge = readFileSync(new URL('../src/components/rating/TierBadge.js', import.meta.url), 'utf8')
  assert.match(badge, /aria-label=\{label\}/)
  assert.match(badge, /title=\{label\}/)
  assert.match(badge, /meta\.style\.badge/)
  assert.match(badge, /provisionalProgressText/)
  const panel = readFileSync(new URL('../src/components/overview/RatingPanel.js', import.meta.url), 'utf8')
  assert.match(panel, /tierRangeRows\(TIERS\)/)
  assert.doesNotMatch(panel, /\b(450|550|650|750)\b/, '等級說明不要寫死分數段')
  assert.match(panel, /\[401, 403, 404\]/) // 沒有權限時整個區塊不顯示
})
