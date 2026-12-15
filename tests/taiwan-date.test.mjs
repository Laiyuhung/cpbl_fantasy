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

import { taiwanDateOfMs, taiwanDateTimeToUtc, taiwanDayStart, taiwanDayEnd } from '../src/lib/shared/taiwanDate.js'

test('taiwanDateOfMs：UTC 16:00 之後已是台灣隔天', () => {
  assert.equal(taiwanDateOfMs(Date.parse('2026-03-01T15:59:59Z')), '2026-03-01')
  assert.equal(taiwanDateOfMs(Date.parse('2026-03-01T16:00:00Z')), '2026-03-02')
})

test('taiwanDateTimeToUtc／taiwanDayStart／taiwanDayEnd：以台灣時間為準，格式錯誤是 Invalid Date', () => {
  assert.equal(taiwanDateTimeToUtc('2026-03-01', '18:35').toISOString(), '2026-03-01T10:35:00.000Z')
  assert.equal(taiwanDateTimeToUtc('2026-03-01').toISOString(), '2026-02-28T16:00:00.000Z')
  assert.equal(taiwanDayStart('2026-03-01').toISOString(), '2026-02-28T16:00:00.000Z')
  assert.equal(taiwanDayEnd('2026-03-01').toISOString(), '2026-03-01T15:59:59.999Z')
  assert.ok(Number.isNaN(taiwanDateTimeToUtc('abc', 'x').getTime()))
})

import { execFileSync, spawnSync } from 'node:child_process'

test('後端與共用程式不再自己手算台灣時間（8*3600、+08:00 都收進 taiwanDate.js）', () => {
  const out = execFileSync('git', ['grep', '-nE', '8 ?\\* ?3600|\\+08:00', '--', 'src/app/api', 'src/lib'], { encoding: 'utf8' }).split('\n')
    .filter(Boolean)
    // 註解、taiwanDate.js 本身不算
    .filter((l) => !l.startsWith('src/lib/shared/taiwanDate.js:') && !/^[^:]+:\d+:\s*(\/\/|\*|\/\*)/.test(l) && !/\/\/.*(\+08:00|8 ?\* ?3600)/.test(l))
  assert.deepEqual(out, [])
})

test('後端與共用程式不再用 toLocaleString(en-US, Asia/Taipei) 取台灣日期（伺服器時區不是 UTC 時會差一天；#242）', () => {
  // git grep 沒有符合時結束碼是 1（不是錯誤），所以用 spawnSync
  const out = spawnSync('git', ['grep', '-nE', 'toLocaleString\\([\'"]en-US[\'"], *\\{ *timeZone: *[\'"]Asia/Taipei', '--', 'src/app/api', 'src/lib'], { encoding: 'utf8' }).stdout.split('\n')
    .filter(Boolean)
    .filter((l) => !/^[^:]+:\d+:\s*(\/\/|\*|\/\*)/.test(l))
  assert.deepEqual(out, [])
})
