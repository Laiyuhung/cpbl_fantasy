import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { trapTarget, FOCUSABLE_SELECTOR } from '../src/lib/shared/focusTrap.js'
import { loadRenderer } from './helpers/render-component.mjs'

// #521 建議 1：對話框（加入頁的「目前無法加入」遮罩）顯示時，焦點不能跑到對話框外（導覽列、BODY）。
//   純函式 trapTarget 決定「這次 Tab 要不要攔、移到哪裡」；元件把它接到 keydown（capture）與 focusin。
//   真正的焦點落點用真的瀏覽器驗（PR 描述有指令與結果）；這裡驗邏輯與接線。

test('trapTarget：在頭尾循環；中間讓瀏覽器照常移動', () => {
  assert.equal(trapTarget({ count: 2, activeIndex: 0, shift: false }), null)
  assert.deepEqual(trapTarget({ count: 2, activeIndex: 1, shift: false }), { index: 0 }, '最後一個按 Tab → 回到第一個')
  assert.deepEqual(trapTarget({ count: 2, activeIndex: 0, shift: true }), { index: 1 }, '第一個按 Shift+Tab → 跳到最後一個')
  assert.equal(trapTarget({ count: 2, activeIndex: 1, shift: true }), null)
  assert.equal(trapTarget({ count: 3, activeIndex: 1, shift: false }), null)
  assert.equal(trapTarget({ count: 3, activeIndex: 1, shift: true }), null)
})

test('trapTarget：焦點在對話框外（-1：導覽列、BODY）→ Tab 拉到第一個、Shift+Tab 拉到最後一個', () => {
  assert.deepEqual(trapTarget({ count: 2, activeIndex: -1, shift: false }), { index: 0 })
  assert.deepEqual(trapTarget({ count: 2, activeIndex: -1, shift: true }), { index: 1 })
})

test('trapTarget：只有一個元素時，Tab 與 Shift+Tab 都留在它身上', () => {
  assert.deepEqual(trapTarget({ count: 1, activeIndex: 0, shift: false }), { index: 0 })
  assert.deepEqual(trapTarget({ count: 1, activeIndex: 0, shift: true }), { index: 0 })
})

test('trapTarget：對話框內沒有任何可聚焦元素 → 焦點留在對話框本身', () => {
  for (const count of [0, -1, NaN, undefined]) assert.deepEqual(trapTarget({ count, activeIndex: -1 }), { dialog: true })
})

test('trapTarget：模擬 200 次連續按 Tab／Shift+Tab，焦點永遠在 [0, count) 內', () => {
  for (const count of [1, 2, 3, 5]) {
    let active = -1
    let seed = count * 7919
    for (let i = 0; i < 200; i++) {
      seed = (seed * 1103515245 + 12345) >>> 0
      const shift = (seed >> 16) % 2 === 0
      const t = trapTarget({ count, activeIndex: active, shift })
      // 瀏覽器照常移動時：中間的元素往前或往後一格（不會超過頭尾，因為頭尾都被攔下）
      active = t === null ? active + (shift ? -1 : 1) : t.index
      assert.ok(active >= 0 && active < count, `count=${count} i=${i} active=${active}`)
    }
  }
})

test('FOCUSABLE_SELECTOR：包含按鈕、連結、輸入；排除 disabled 與 tabindex=-1', () => {
  assert.match(FOCUSABLE_SELECTOR, /button:not\(\[disabled\]\)/)
  assert.match(FOCUSABLE_SELECTOR, /a\[href\]/)
  assert.match(FOCUSABLE_SELECTOR, /\[tabindex\]:not\(\[tabindex="-1"\]\)/)
})

// ───────── 元件接線 ─────────
const { render } = await loadRenderer('components/league/JoinBlockGuard.js')
const SRC = readFileSync(new URL('../src/components/league/JoinBlockGuard.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const CODE = SRC.replace(/^\s*\/\/.*$/gm, '')

test('JoinBlockGuard：對話框本身可以拿焦點（tabindex="-1"），沒有可聚焦元素時焦點留在它身上', () => {
  const html = render({ blocked: true, message: 'x', onHome: () => {}, children: 'BG' })
  const dialog = html.match(/<[a-z]+[^>]*data-testid="join-blocked-dialog"[^>]*>/)[0]
  assert.match(dialog, /tabindex="-1"/)
  assert.match(dialog, /role="dialog"/)
  assert.match(dialog, /aria-modal="true"/)
})

test('JoinBlockGuard：焦點循環接線——keydown（capture）處理 Tab、focusin 把跑到外面的焦點拉回來；兩者在 blocked 結束時移除', () => {
  assert.match(CODE, /trapTarget\(\{ count: list\.length, activeIndex: list\.indexOf\(document\.activeElement\), shift: e\.shiftKey \}\)/)
  assert.match(CODE, /document\.addEventListener\('keydown', onKeyDown, true\)/)
  assert.match(CODE, /document\.addEventListener\('focusin', onFocusIn\)/)
  assert.match(CODE, /document\.removeEventListener\('keydown', onKeyDown, true\)/)
  assert.match(CODE, /document\.removeEventListener\('focusin', onFocusIn\)/)
  assert.match(CODE, /if \(!dialog\.contains\(document\.activeElement\)\) place\(\{ index: 0 \}\)/, '遮罩剛出現或焦點掉到 BODY 時移進對話框')
  assert.match(CODE, /if \(e\.key !== 'Tab'\) return/)
})

test('JoinBlockGuard：按鈕集合改變（「瀏覽公開聯盟」晚一步被收掉）要重新跑 effect，把掉到 BODY 的焦點拉回對話框', () => {
  assert.match(CODE, /const hasBrowse = Boolean\(onBrowse\)/)
  assert.match(CODE, /\}, \[blocked, hasBrowse\]\)/)
  assert.match(CODE, /\{hasBrowse && <button/)
})

test('JoinBlockGuard：沒有被擋住時不接任何全域事件', () => {
  assert.match(CODE, /if \(!blocked\) return undefined/)
})
