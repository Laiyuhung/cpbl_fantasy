import test from 'node:test'
import assert from 'node:assert/strict'
import { createTrailingRunner } from '../src/lib/shared/trailingRunner.js'

// 假計時器：手動推進時間
function fakeTimers() {
  let now = 0, id = 0; const q = new Map()
  return {
    setTimeout: (fn, ms) => { q.set(++id, { at: now + ms, fn }); return id },
    clearTimeout: (i) => { q.delete(i) },
    advance(ms) { now += ms; for (const [i, t] of [...q]) if (t.at <= now) { q.delete(i); t.fn() } },
  }
}

test('連續 schedule 只在最後一次之後執行一次（每次重新計時）', () => {
  const t = fakeTimers(); let n = 0
  const r = createTrailingRunner(() => { n++ }, 8000, t)
  r.schedule(); t.advance(5000); r.schedule(); t.advance(5000); r.schedule()
  assert.equal(n, 0); assert.equal(r.pending, true)
  t.advance(7999); assert.equal(n, 0)
  t.advance(1); assert.equal(n, 1); assert.equal(r.pending, false)
  t.advance(60000); assert.equal(n, 1)
})
test('flush：有排程就立刻執行並取消計時；沒排程什麼都不做', () => {
  const t = fakeTimers(); let n = 0
  const r = createTrailingRunner(() => { n++ }, 8000, t)
  assert.equal(r.flush(), undefined); assert.equal(n, 0)
  r.schedule(); r.flush(); assert.equal(n, 1)
  t.advance(20000); assert.equal(n, 1) // 不會再跑第二次
})
test('cancel：取消後不執行；之後可以再排程', () => {
  const t = fakeTimers(); let n = 0
  const r = createTrailingRunner(() => { n++ }, 1000, t)
  r.schedule(); r.cancel(); t.advance(5000); assert.equal(n, 0)
  r.schedule(); t.advance(1000); assert.equal(n, 1)
})
