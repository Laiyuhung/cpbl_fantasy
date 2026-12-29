import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createCutoff, createClosedMessage, createCutoffHint, joinClosedMessage, CREATE_CUTOFF_DAYS } from '../src/lib/shared/createCutoff.js'

// #507：最晚可選開始計分日（options 最晚的一天）的前 5 天起停止建立與續開；過了最晚可選日才收掉「加入」。
// 2027 賽季：前 4 個對戰週的第一天是可選的開始計分日 → 最晚可選日 2027-04-17、截止日 2027-04-12。
const OPTIONS = ['2027.3.27', '2027.4.3', '2027.4.10', '2027.4.17']
const at = (today, options = OPTIONS, extra = {}) => createCutoff({ options, today, ...extra })

test('截止天數是 5 天（常數）', () => {
  assert.equal(CREATE_CUTOFF_DAYS, 5)
})

test('日期：最晚可選日、截止日（往前推 5 天）、與 YYYY.M.D 的轉換', () => {
  const c = at('2027-03-01')
  assert.equal(c.lastOptionDate, '2027-04-17')
  assert.equal(c.cutoffDate, '2027-04-12')
})

test('邊界：截止日前一天 → 開放；截止日當天（含）→ 已截止', () => {
  const before = at('2027-04-11')
  assert.equal(before.closed, false)
  assert.equal(before.reason, 'open')
  assert.equal(before.daysLeft, 1)
  const day = at('2027-04-12')
  assert.equal(day.closed, true)
  assert.equal(day.reason, 'season-closed')
  assert.equal(day.daysLeft, 0)
  assert.equal(at('2027-04-13').closed, true)
})

test('邊界：最晚可選日當天還不算「過了」，隔天才算（加入公開聯盟的入口用）', () => {
  assert.equal(at('2027-04-16').pastLastOption, false)
  assert.equal(at('2027-04-17').pastLastOption, false, '當天仍可加入')
  assert.equal(at('2027-04-18').pastLastOption, true)
  assert.equal(at('2027-06-01').pastLastOption, true)
})

test('三個階段：截止前／截止日起到最晚可選日當天／過了最晚可選日', () => {
  const phase = (d) => { const c = at(d); return [c.closed, c.pastLastOption] }
  assert.deepEqual(phase('2027-03-01'), [false, false]) // 全部顯示、不擋
  assert.deepEqual(phase('2027-04-11'), [false, false])
  assert.deepEqual(phase('2027-04-12'), [true, false]) // 建立與續開收掉；加入仍開放
  assert.deepEqual(phase('2027-04-17'), [true, false])
  assert.deepEqual(phase('2027-04-18'), [true, true]) // 三個都收掉
})

test('daysLeft：開放中是距離截止日的天數，已截止是 0', () => {
  assert.equal(at('2027-04-07').daysLeft, 5)
  assert.equal(at('2027-04-08').daysLeft, 4)
  assert.equal(at('2027-04-12').daysLeft, 0)
  assert.equal(at('2027-03-13').daysLeft, 30)
})

test('options 空（賽季週次表還沒建）→ 關閉建立與續開（no-options），但不知道賽季所以不收「加入」', () => {
  for (const options of [[], null, undefined, ['abc', '2027.13.40', '']]) {
    const c = createCutoff({ options, today: '2027-04-01' })
    assert.equal(c.closed, true)
    assert.equal(c.reason, 'no-options')
    assert.equal(c.pastLastOption, false)
    assert.equal(c.cutoffDate, null)
    assert.equal(c.lastOptionDate, null)
  }
})

test('options 不照順序、夾雜無效字串：取最晚的有效日期', () => {
  const c = createCutoff({ options: ['2027.4.10', 'x', '2027.4.17', '2027.3.27'], today: '2027-04-11' })
  assert.equal(c.lastOptionDate, '2027-04-17')
  assert.equal(c.closed, false)
})

test('跨月、跨年：1 月初的最晚可選日 → 截止日在前一年 12 月', () => {
  const o = ['2027.1.3']
  assert.equal(createCutoff({ options: o, today: '2026-12-28' }).cutoffDate, '2026-12-29')
  assert.equal(createCutoff({ options: o, today: '2026-12-28' }).closed, false)
  assert.equal(createCutoff({ options: o, today: '2026-12-29' }).closed, true)
  assert.equal(createCutoff({ options: ['2027.3.3'], today: '2027-02-26' }).cutoffDate, '2027-02-26', '跨月（2027 不是閏年：3/3 往前 5 天是 2/26）')
  assert.equal(createCutoff({ options: ['2028.3.3'], today: '2028-02-27' }).cutoffDate, '2028-02-27', '閏年 2/29 存在')
})

test('cutoffDays 可以覆寫（預設 5）', () => {
  assert.equal(at('2027-04-13', OPTIONS, { cutoffDays: 3 }).closed, false)
  assert.equal(at('2027-04-14', OPTIONS, { cutoffDays: 3 }).closed, true)
})

test('說明文字：截止後寫出最晚開始計分日、截止日與「建立／續開」', () => {
  const c = at('2027-04-13')
  const msg = createClosedMessage(c, '建立')
  assert.match(msg, /已停止建立聯盟/)
  assert.match(msg, /2027\.4\.17/)
  assert.match(msg, /2027\.4\.12/)
  assert.match(createClosedMessage(c, '續開'), /已停止續開聯盟/)
  assert.match(createClosedMessage(createCutoff({ options: [], today: '2027-04-13' }), '建立'), /沒有可選的開始計分日/)
})

test('快截止的小提醒：只在截止前 5 天內顯示', () => {
  assert.equal(createCutoffHint(at('2027-03-01')), '')
  assert.equal(createCutoffHint(at('2027-04-06')), '', '還有 6 天')
  assert.match(createCutoffHint(at('2027-04-07')), /^5 天後（2027\.4\.12 起）停止建立與續開聯盟/)
  assert.match(createCutoffHint(at('2027-04-11')), /^1 天後/)
  assert.equal(createCutoffHint(at('2027-04-12')), '', '已截止不顯示提醒')
  assert.equal(createCutoffHint(null), '')
})

test('加入被擋的說明：寫明已停止加入與最晚開始計分日', () => {
  const msg = joinClosedMessage(at('2027-04-18'))
  assert.match(msg, /本賽季已停止加入聯盟/)
  assert.match(msg, /2027\.4\.17/)
})

// #514：網站管理員在已截止的建立頁，只能看到琥珀色「已停止」橫幅，不能同時看到「0 天後停止」的灰色提醒。
test('createCutoffHint：已截止（closed: true）不顯示提醒，即使 daysLeft 是 0 或在 5 天內', () => {
  assert.equal(createCutoffHint({ closed: true, cutoffDate: '2027-04-12', daysLeft: 0 }), '')
  assert.equal(createCutoffHint({ closed: true, cutoffDate: '2027-04-12', daysLeft: 3 }), '')
  assert.match(createCutoffHint({ closed: false, cutoffDate: '2027-04-12', daysLeft: 3 }), /^3 天後/)
  assert.equal(createCutoffHint({ closed: false, cutoffDate: '2027-04-12', daysLeft: 6 }), '', '超過 5 天不提醒')
})

test('接線：建立頁把實際的 closed 傳給 createCutoffHint（不是寫死 false）', () => {
  const src = readFileSync(new URL('../src/app/create_league/page.js', import.meta.url), 'utf8')
  const call = src.match(/createCutoffHint\(\{[^}]*\}\)/)
  assert.ok(call, '找不到 createCutoffHint 呼叫')
  assert.match(call[0], /closed:\s*Boolean\(info\.closed\)/)
  assert.doesNotMatch(call[0], /closed:\s*false/)
})

test('接線：加入頁因賽季截止（joinBlocked）也要模糊內容並擋住點擊與鍵盤，與既有原因一致（共用同一個 blocked，由 JoinBlockGuard 處理，見 tests/join-block-guard.test.mjs）', () => {
  const src = readFileSync(new URL('../src/app/league/[leagueId]/join/page.js', import.meta.url), 'utf8')
  assert.match(src, /const blocked = Boolean\(joinBlockedReason \|\| joinBlocked\)/)
  assert.match(src, /<JoinBlockGuard[\s\S]*?blocked=\{blocked\}/)
  const guard = readFileSync(new URL('../src/components/league/JoinBlockGuard.js', import.meta.url), 'utf8')
  assert.match(guard, /blocked \? 'pointer-events-none blur-sm' : ''/)
})

