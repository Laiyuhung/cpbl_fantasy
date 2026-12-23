// 換頁進度條的判斷（什麼點擊／導向算「換頁」）與狀態（開始、結束、超時保險）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { targetChangesPath, isInternalNavClick, startNav, finishNav, isNavActive, subscribeNav, createBarController } from '../src/lib/client/navProgress.js'

const here = { origin: 'https://site.test', pathname: '/home' }
const click = (over = {}) => ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...over })
const anchor = (href, attrs = {}) => ({ target: '', getAttribute: (k) => (k === 'href' ? href : null), hasAttribute: (k) => k in attrs, href, ...attrs })

test('導向：路徑不同才算換頁；只改查詢字串／# 不算；別的網站不算', () => {
  assert.equal(targetChangesPath('/league/1', here), true)
  assert.equal(targetChangesPath('https://site.test/profile?x=1', here), true)
  assert.equal(targetChangesPath('/home?tab=2', here), false, '同一頁只換查詢字串')
  assert.equal(targetChangesPath('/home#top', here), false)
  assert.equal(targetChangesPath('#top', here), false)
  assert.equal(targetChangesPath('https://other.test/league/1', here), false)
  for (const bad of ['', null, undefined, 'javascript:void(0)', 'mailto:a@b.c', 'tel:123']) assert.equal(targetChangesPath(bad, here), false, String(bad))
})

test('點擊：一般站內連結算；新分頁、修飾鍵、下載、target=_blank、右鍵不算', () => {
  assert.equal(isInternalNavClick(click(), anchor('/league/1'), here), true)
  assert.equal(isInternalNavClick(click({ metaKey: true }), anchor('/league/1'), here), false)
  assert.equal(isInternalNavClick(click({ ctrlKey: true }), anchor('/league/1'), here), false)
  assert.equal(isInternalNavClick(click({ shiftKey: true }), anchor('/league/1'), here), false)
  assert.equal(isInternalNavClick(click({ button: 1 }), anchor('/league/1'), here), false, '中鍵')
  assert.equal(isInternalNavClick(click({ button: 2 }), anchor('/league/1'), here), false, '右鍵')
  assert.equal(isInternalNavClick(click(), anchor('/league/1', { target: '_blank' }), here), false)
  assert.equal(isInternalNavClick(click(), anchor('/file.pdf', { download: '' }), here), false)
  assert.equal(isInternalNavClick(click(), anchor('/home'), here), false, '連到目前這頁')
  assert.equal(isInternalNavClick(click(), anchor('https://x.test/a'), here), false, '外部連結')
  assert.equal(isInternalNavClick(click(), null, here), false)
})

test('狀態：startNav 通知訂閱者、finishNav 收起；重複呼叫不會重複通知', () => {
  const seen = []
  const off = subscribeNav((on) => seen.push(on))
  startNav(); startNav()
  assert.equal(isNavActive(), true)
  finishNav(); finishNav()
  assert.equal(isNavActive(), false)
  assert.deepEqual(seen, [true, false])
  off()
  startNav(); finishNav()
  assert.deepEqual(seen, [true, false], '取消訂閱後不再通知')
})

test('超時保險：一直沒換頁，到時間自動收起（不讓進度條掛著）', async () => {
  const seen = []
  const off = subscribeNav((on) => seen.push(on))
  startNav(30)
  assert.equal(isNavActive(), true)
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(isNavActive(), false)
  assert.deepEqual(seen, [true, false])
  off()
})

test('全站只用包裝過的 useRouter：沒有檔案直接從 next/navigation 匯入 useRouter（navigation.js 本身例外）', () => {
  const root = fileURLToPath(new URL('../src/', import.meta.url))
  const offenders = []
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, e.name)
      if (e.isDirectory()) { walk(full); continue }
      if (!e.name.endsWith('.js')) continue
      const text = readFileSync(full, 'utf8')
      if (/import\s*\{[^}]*\buseRouter\b[^}]*\}\s*from\s*'next\/navigation'/.test(text)) offenders.push(relative(root, full).split(sep).join('/'))
    }
  }
  walk(root)
  assert.deepEqual(offenders, ['lib/client/navigation.js'])
})

test('root layout 有掛換頁進度條', () => {
  const layout = readFileSync(new URL('../src/app/layout.js', import.meta.url), 'utf8')
  assert.match(layout, /import NavProgress from '@\/components\/NavProgress'/)
  assert.match(layout, /<NavProgress \/>/)
})

// 假計時器：手動推進時間
function fakeTimers() {
  let now = 0, id = 0; const q = new Map()
  return {
    setTimeout: (fn, ms) => { q.set(++id, { at: now + ms, fn }); return id },
    clearTimeout: (i) => { q.delete(i) },
    advance(ms) { now += ms; for (const [i, t] of [...q]) if (t.at <= now) { q.delete(i); t.fn() } },
    pending: () => q.size,
  }
}

test('淡出計時器：淡出途中又開始新的換頁 → 前一次的消失計時被取消，新的進度條不會被提前關掉', () => {
  const t = fakeTimers(); const states = []
  const c = createBarController((s) => states.push(s), { fadeMs: 350, timers: t })
  c.onNav(true)
  c.onNav(false) // 第一次換頁結束：開始淡出（350ms 後才消失）
  t.advance(200)
  c.onNav(true) // 淡出途中，第二次換頁開始
  assert.equal(t.pending(), 0, '前一次的消失計時要被取消')
  t.advance(1000)
  assert.deepEqual(states[states.length - 1], { active: true, leaving: false }, '新的進度條仍在顯示')
  c.onNav(false); t.advance(349)
  assert.deepEqual(states[states.length - 1], { active: true, leaving: true })
  t.advance(1)
  assert.deepEqual(states[states.length - 1], { active: false, leaving: false }, '淡出時間到才消失')
})

test('淡出計時器：元件卸載（dispose）時取消，之後不再呼叫 onChange', () => {
  const t = fakeTimers(); let calls = 0
  const c = createBarController(() => { calls++ }, { timers: t })
  c.onNav(true); c.onNav(false)
  const before = calls
  c.dispose()
  assert.equal(t.pending(), 0)
  t.advance(5000)
  assert.equal(calls, before, '卸載後不能再 setState')
})

test('NavProgress 使用 createBarController（淡出計時器不能直接寫在元件裡而沒有清除）', () => {
  const src = readFileSync(new URL('../src/components/NavProgress.js', import.meta.url), 'utf8')
  assert.match(src, /createBarController\(setBar\)/)
  assert.match(src, /controller\.dispose\(\)/)
  assert.ok(!/setTimeout\(/.test(src), '元件裡不直接用 setTimeout')
})
