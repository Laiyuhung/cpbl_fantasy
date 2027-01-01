import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { TIERS, PROVISIONAL_TIER, tierOf } from '../src/lib/shared/rating.js'
import {
  TIER_STYLES, TIER_SHAPES, TIER_ORDER, PROVISIONAL_KEY, PROVISIONAL_GAMES, TAILWIND_HEX, DELTA_TONE_CLASSES,
  tierMeta, tierKeyOf, provisionalProgressText, tierRangeRows, deltaDisplay,
  contrastRatio, colorTokens, badgeContrast, classContrast, SURFACE_HEX,
  hexFor, SITE_LIGHT_OVERRIDES, SITE_LIGHT_BG_WHITE,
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
        const ratio = contrastRatio(hexFor(text, mode, 'text'), hexFor(surface, mode, 'bg'))
        assert.ok(ratio >= 4.5, `${tone}／${mode}：${text} 對 ${surface} 只有 ${ratio.toFixed(2)}:1`)
      }
    }
  }
})

// 審查必修 3：淺色模式網站把 slate 50～300 與 bg-white 換成米色，對比要用「實際渲染的底色」算。
test('對比用網站實際的淺色底色：色值與 src/app/globals.css 一致（不一致就是有人改了米色卻沒更新這裡）', () => {
  const css = readFileSync(new URL('../src/app/globals.css', import.meta.url), 'utf8')
  const block = /:root:not\(\.dark\)\s*\{([^}]*)\}/.exec(css)
  assert.ok(block, '找不到淺色模式的 :root:not(.dark) 區塊')
  for (const [token, hex] of Object.entries(SITE_LIGHT_OVERRIDES)) {
    const m = new RegExp(`--color-${token}:\\s*(#[0-9a-fA-F]{6})`).exec(block[1])
    assert.ok(m, `globals.css 沒有 --color-${token}`)
    assert.equal(m[1].toLowerCase(), hex, `${token} 的米色與 globals.css 不一致`)
  }
  const bg = /--background:\s*(#[0-9a-fA-F]{6})/.exec(block[1])
  assert.equal(bg[1].toLowerCase(), TAILWIND_HEX['site-page'], '頁面底色 site-page 與 globals.css 的 --background 不一致')
  const white = /:root:not\(\.dark\) \.bg-white,[^{]*\{\s*background-color:\s*(#[0-9a-fA-F]{6})/.exec(css)
  assert.ok(white, '找不到 bg-white 的覆寫')
  assert.equal(white[1].toLowerCase(), SITE_LIGHT_BG_WHITE, 'bg-white 的奶油白與 globals.css 不一致')
  // 淺色的頁面底色清單包含網站實際用到的幾種底（奶油白、米色卡片、頁面底）
  assert.deepEqual(SURFACE_HEX.light.map((t) => hexFor(t, 'light', 'bg')), [SITE_LIGHT_BG_WHITE, '#f6efe0', '#eee3cc', '#f1e8d5'])
  // 深色模式不受影響
  assert.equal(hexFor('slate-900', 'dark', 'bg'), TAILWIND_HEX['slate-900'])
})

test('米色底上 text-slate-500 對比不足（約 4.0:1，審查實測 4.05／4.08），text-slate-600 夠（≥ 4.5）', () => {
  assert.ok(classContrast('text-slate-500', 'light').ratio < 4.5)
  assert.ok(classContrast('text-slate-600', 'light').ratio >= 4.5)
  assert.ok(classContrast('text-slate-700', 'light').ratio >= 4.5)
})

test('RatingPanel 的淺色文字（不含 dark: 與裝飾用的 aria-hidden）對網站實際底色都 ≥ 4.5:1', () => {
  const lines = readFileSync(new URL('../src/components/overview/RatingPanel.js', import.meta.url), 'utf8').split(/\r?\n/)
  const found = []
  for (const line of lines) {
    if (/aria-hidden/.test(line)) continue // 裝飾用的符號（例如展開箭頭）不需要對比
    for (const m of line.matchAll(/(?<![\w:-])text-(slate-\d+)\b/g)) found.push(m[1])
  }
  assert.ok(found.length >= 5, '應該掃到數個淺色文字色票')
  for (const token of new Set(found)) {
    const ratio = classContrast(`text-${token}`, 'light').ratio
    assert.ok(ratio >= 4.5, `RatingPanel 用了 text-${token}，淺色底上只有 ${ratio.toFixed(2)}:1`)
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

test('tierKeyOf：判定交給 rating.js 的 tierOf；沒有定位期，0 場也有真實等級（#484 2027-01-01 決定）', () => {
  assert.equal(PROVISIONAL_GAMES, 10)
  assert.equal(tierKeyOf(449.99, 10), 'bronze')
  assert.equal(tierKeyOf(450, 10), 'silver')
  assert.equal(tierKeyOf(550, 10), 'gold')
  assert.equal(tierKeyOf(650, 10), 'platinum')
  assert.equal(tierKeyOf(750, 10), 'diamond')
  assert.equal(tierKeyOf(900, 9), 'diamond')
  assert.equal(tierKeyOf(300, 0), 'bronze')
  assert.equal(tierKeyOf(500, 0), 'silver')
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
