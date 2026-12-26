import test from 'node:test'
import assert from 'node:assert/strict'
import { shouldRestoreFocus, nextTrapTarget } from '../src/lib/client/popoverFocus.js'

// 同分說明視窗的焦點決策（#397／#403）：純函式，直接測輸入輸出。
const el = (name) => ({ name })
const panelWith = (...children) => ({ name: 'panel', contains: (x) => children.includes(x) })

test('shouldRestoreFocus：焦點在「!」或在面板內才還焦點，其餘（含 body、輸入框、iframe）不還', () => {
  const button = el('btn'), close = el('close'), input = el('input'), body = el('body'), iframe = el('iframe')
  const panel = panelWith(close)
  assert.equal(shouldRestoreFocus({ active: null, button, panel }), false)
  assert.equal(shouldRestoreFocus({ active: undefined, button, panel }), false)
  assert.equal(shouldRestoreFocus({ active: button, button, panel }), true)
  assert.equal(shouldRestoreFocus({ active: close, button, panel }), true)
  for (const other of [input, body, iframe]) assert.equal(shouldRestoreFocus({ active: other, button, panel }), false, other.name)
})

test('shouldRestoreFocus：按鈕或面板還不存在（ref 是 null）也不會丟例外', () => {
  const input = el('input')
  assert.equal(shouldRestoreFocus({ active: input, button: null, panel: null }), false)
  assert.equal(shouldRestoreFocus({ active: input, button: el('b'), panel: undefined }), false)
  assert.equal(shouldRestoreFocus({ active: null, button: null, panel: null }), false)
})

test('nextTrapTarget：沒有可聚焦元素 → 留在面板本身（Tab 與 Shift+Tab 都一樣）', () => {
  const panel = el('panel')
  assert.equal(nextTrapTarget({ shift: false, active: panel, first: undefined, last: undefined, panel, count: 0 }), panel)
  assert.equal(nextTrapTarget({ shift: true, active: panel, first: undefined, last: undefined, panel, count: 0 }), panel)
})

test('nextTrapTarget：Shift+Tab 在面板本身或第一個 → 繞到最後一個', () => {
  const panel = el('panel'), a = el('a'), c = el('c')
  assert.equal(nextTrapTarget({ shift: true, active: panel, first: a, last: c, panel, count: 3 }), c)
  assert.equal(nextTrapTarget({ shift: true, active: a, first: a, last: c, panel, count: 3 }), c)
})

test('nextTrapTarget：Tab 在最後一個 → 繞回第一個', () => {
  const panel = el('panel'), a = el('a'), c = el('c')
  assert.equal(nextTrapTarget({ shift: false, active: c, first: a, last: c, panel, count: 3 }), a)
})

test('nextTrapTarget：中間位置、以及 Tab 在面板本身／第一個、Shift+Tab 在最後一個，都不攔截（null）', () => {
  const panel = el('panel'), a = el('a'), b = el('b'), c = el('c')
  assert.equal(nextTrapTarget({ shift: false, active: b, first: a, last: c, panel, count: 3 }), null)
  assert.equal(nextTrapTarget({ shift: true, active: b, first: a, last: c, panel, count: 3 }), null)
  assert.equal(nextTrapTarget({ shift: false, active: panel, first: a, last: c, panel, count: 3 }), null)
  assert.equal(nextTrapTarget({ shift: true, active: c, first: a, last: c, panel, count: 3 }), null)
  assert.equal(nextTrapTarget({ shift: false, active: a, first: a, last: c, panel, count: 3 }), null)
})

test('nextTrapTarget：只有一個可聚焦元素時，Tab 與 Shift+Tab 都繞回它自己；從面板本身按 Shift+Tab 也進它', () => {
  const panel = el('panel'), only = el('close')
  assert.equal(nextTrapTarget({ shift: false, active: only, first: only, last: only, panel, count: 1 }), only)
  assert.equal(nextTrapTarget({ shift: true, active: only, first: only, last: only, panel, count: 1 }), only)
  assert.equal(nextTrapTarget({ shift: true, active: panel, first: only, last: only, panel, count: 1 }), only)
  assert.equal(nextTrapTarget({ shift: false, active: panel, first: only, last: only, panel, count: 1 }), null) // 從面板本身 Tab：瀏覽器自然會移到關閉鈕
})
