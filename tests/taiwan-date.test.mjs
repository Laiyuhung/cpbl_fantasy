import test from 'node:test'
import assert from 'node:assert/strict'
import { getTaiwanDateString, taiwanToday, addDays, addTaiwanDays, shiftToTaiwan } from '../src/lib/shared/taiwanDate.js'

const at = (iso) => new Date(iso)

test('台灣日界線：UTC 15:59:59 還是當天，16:00:00 進入隔天', () => {
  assert.equal(getTaiwanDateString(at('2026-12-12T15:59:59Z')), '2026-12-12')
  assert.equal(getTaiwanDateString(at('2026-12-12T16:00:00Z')), '2026-12-13')
  assert.equal(getTaiwanDateString(at('2026-12-12T00:00:00Z')), '2026-12-12')
})
test('跨月、跨年、閏年', () => {
  assert.equal(getTaiwanDateString(at('2026-12-31T16:00:00Z')), '2027-01-01')
  assert.equal(getTaiwanDateString(at('2027-02-28T16:00:00Z')), '2027-03-01') // 2027 不是閏年
  assert.equal(getTaiwanDateString(at('2028-02-28T16:00:00Z')), '2028-02-29') // 2028 是閏年
  assert.equal(getTaiwanDateString(at('2028-02-29T16:00:00Z')), '2028-03-01')
})
test('taiwanToday 與 getTaiwanDateString(new Date()) 相同', () => {
  assert.equal(taiwanToday(), getTaiwanDateString(new Date()))
  assert.match(taiwanToday(), /^\d{4}-\d{2}-\d{2}$/)
})
test('addDays：加減天數、跨月跨年，且與 addTaiwanDays 一致', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2027-03-01', -1), '2027-02-28')
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
  assert.equal(addDays('2026-12-12', 0), '2026-12-12')
  assert.equal(addDays('2026-12-12', 30), addTaiwanDays('2026-12-12', 30))
})
test('shiftToTaiwan：平移 +8 小時（用 getUTC* 讀出台灣牆上時間）', () => {
  const t = shiftToTaiwan(at('2026-12-12T16:00:00Z'))
  assert.equal(t.getUTCDate(), 13); assert.equal(t.getUTCHours(), 0)
  assert.equal(shiftToTaiwan('2026-12-12T00:00:00Z').toISOString(), '2026-12-12T08:00:00.000Z')
})
