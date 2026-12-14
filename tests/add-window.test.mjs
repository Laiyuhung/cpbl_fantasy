import test from 'node:test'
import assert from 'node:assert/strict'
const { pickAddWindow, loadAddWindow } = await import('../src/lib/server/addWindow.js')

const week = { week_start: '2027-07-12', week_end: '2027-07-25' }

test('有異動週：用異動週的區間，不乘倍數（長週拆成多段異動週）', () => {
  const w = pickAddWindow({ week_start: '2027-07-12', week_end: '2027-07-18' }, 2, week)
  assert.deepEqual(w, { start: '2027-07-12', end: '2027-07-18', multiplier: 1, source: 'add_week' })
})
test('沒有異動週（2026 舊賽季）：聯盟那一週＋舊表倍數，沒資料時倍數 1', () => {
  assert.deepEqual(pickAddWindow(null, 2, week), { start: '2027-07-12', end: '2027-07-25', multiplier: 2, source: 'legacy' })
  assert.equal(pickAddWindow(null, 0, week).multiplier, 1)
})

function fake({ addRow = null, addError = null, legacy = 0 }) {
  return { from: (t) => {
    const b = { select: () => b, eq: () => b, lte: () => b, gte: () => b, order: () => b, limit: () => b,
      maybeSingle: async () => ({ data: addRow, error: addError }),
      then: (r, j) => Promise.resolve({ count: legacy, error: null }).then(r, j) }
    return b
  } }
}
test('loadAddWindow：有異動週用異動週；沒有或查詢失敗退回舊算法', async () => {
  assert.equal((await loadAddWindow(fake({ addRow: { week_start: '2027-07-12', week_end: '2027-07-18' } }), week, '2027-07-15')).source, 'add_week')
  assert.deepEqual(await loadAddWindow(fake({ legacy: 3 }), week, '2027-07-15'), { start: week.week_start, end: week.week_end, multiplier: 3, source: 'legacy' })
  const orig = console.error; console.error = () => {}
  try { assert.equal((await loadAddWindow(fake({ addError: { message: 'x' } }), week, '2027-07-15')).source, 'legacy') } finally { console.error = orig }
})
