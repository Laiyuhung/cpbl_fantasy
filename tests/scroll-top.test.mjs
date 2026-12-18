// 「回到最上」按鈕：什麼時候出現、捲動方式、有掛在 root layout。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { shouldShowScrollTop, scrollTopBehavior, MIN_SHOW_PX } from '../src/lib/client/scrollTop.js'

test('在頁面頂端附近不顯示；往下捲超過一個螢幕高度才顯示', () => {
  assert.equal(shouldShowScrollTop(0, 800), false)
  assert.equal(shouldShowScrollTop(800, 800), false, '剛好一個螢幕高度還不算')
  assert.equal(shouldShowScrollTop(801, 800), true)
  assert.equal(shouldShowScrollTop(5000, 800), true)
})

test('螢幕很矮時至少要捲過 MIN_SHOW_PX', () => {
  assert.equal(shouldShowScrollTop(MIN_SHOW_PX, 300), false)
  assert.equal(shouldShowScrollTop(MIN_SHOW_PX + 1, 300), true)
  assert.equal(shouldShowScrollTop(MIN_SHOW_PX + 1, 0), true, '量不到視窗高度時用下限')
})

test('不合理的輸入不顯示、不丟錯', () => {
  assert.equal(shouldShowScrollTop(undefined, 800), false)
  assert.equal(shouldShowScrollTop(NaN, 800), false)
  assert.equal(shouldShowScrollTop('abc', 800), false)
})

test('減少動態效果 → 直接跳；否則平滑捲動', () => {
  assert.equal(scrollTopBehavior(true), 'auto')
  assert.equal(scrollTopBehavior(false), 'smooth')
  assert.equal(scrollTopBehavior(undefined), 'smooth')
})

test('按鈕層級低於所有彈窗遮罩（最低 z-50）；隱藏時會移走焦點', () => {
  const src = readFileSync(new URL('../src/components/ScrollToTop.js', import.meta.url), 'utf8')
  const z = /z-\[(\d+)\]/.exec(src.slice(src.indexOf('className')))
  assert.ok(z, '要有明確的 z-[n]')
  assert.ok(Number(z[1]) < 50, `按鈕 z-index ${z[1]} 必須小於彈窗遮罩的 z-50`)
  const blurAt = src.indexOf('button.current.blur()')
  const setAt = src.indexOf('setVisible(next)')
  assert.ok(blurAt > 0 && setAt > 0, '要有 blur 與 setVisible(next)')
  assert.ok(blurAt < setAt, '必須在 setVisible 之前 blur（React 把 aria-hidden 寫進 DOM 之前先移走焦點）')
  assert.match(src, /inert=\{!visible\}/, '隱藏時 inert：不能聚焦、不進無障礙樹')
})

test('root layout 有掛 ScrollToTop（全站都有）', () => {
  const layout = readFileSync(new URL('../src/app/layout.js', import.meta.url), 'utf8')
  assert.match(layout, /import ScrollToTop from '@\/components\/ScrollToTop'/)
  assert.match(layout, /<ScrollToTop \/>/)
})
