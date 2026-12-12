import test from 'node:test'
import assert from 'node:assert/strict'
import { createVisiblePoller } from '../src/lib/shared/visiblePoller.js'

const fakeEnv = (hidden = false) => {
  const listeners = new Set(); let now = 0; const jobs = new Map(); let id = 0
  const doc = { hidden, addEventListener: (_, f) => listeners.add(f), removeEventListener: (_, f) => listeners.delete(f) }
  const timers = {
    setInterval: (f, ms) => { jobs.set(++id, { f, ms, next: now + ms }); return id },
    clearInterval: (i) => jobs.delete(i),
  }
  const advance = (ms) => { const end = now + ms; for (;;) { const due = [...jobs.values()].filter(j => j.next <= end).sort((a, b) => a.next - b.next)[0]; if (!due) break; now = due.next; due.next += due.ms; due.f() } now = end }
  const setHidden = (h) => { doc.hidden = h; listeners.forEach(f => f()) }
  return { doc, timers, advance, setHidden, listeners, jobs }
}

test('可見時依間隔輪詢', () => {
  const e = fakeEnv(); let n = 0
  createVisiblePoller(() => n++, 1000, e.doc, e.timers); e.advance(3500)
  assert.equal(n, 3)
})
test('背景時暫停；回到前景立刻補抓一次並繼續輪詢', () => {
  const e = fakeEnv(); let n = 0
  createVisiblePoller(() => n++, 1000, e.doc, e.timers)
  e.advance(1000); assert.equal(n, 1)
  e.setHidden(true); e.advance(60000); assert.equal(n, 1)       // 背景一分鐘：沒有任何請求
  e.setHidden(false); assert.equal(n, 2)                         // 回前景立刻補抓
  e.advance(2000); assert.equal(n, 4)
})
test('一開始就在背景：不輪詢，回前景才開始', () => {
  const e = fakeEnv(true); let n = 0
  createVisiblePoller(() => n++, 1000, e.doc, e.timers); e.advance(10000); assert.equal(n, 0)
  e.setHidden(false); assert.equal(n, 1); e.advance(1000); assert.equal(n, 2)
})
test('stop：清除計時器與事件監聽，之後不再呼叫', () => {
  const e = fakeEnv(); let n = 0
  const stop = createVisiblePoller(() => n++, 1000, e.doc, e.timers); stop()
  assert.equal(e.jobs.size, 0); assert.equal(e.listeners.size, 0)
  e.advance(5000); e.setHidden(false); assert.equal(n, 0)
})
test('重複觸發 visible 不會建立多個計時器', () => {
  const e = fakeEnv(); createVisiblePoller(() => {}, 1000, e.doc, e.timers)
  e.setHidden(false); e.setHidden(false); assert.equal(e.jobs.size, 1)
})
