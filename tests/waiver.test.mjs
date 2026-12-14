import test from 'node:test'
import assert from 'node:assert/strict'
import { isWaiverClosed, parseWaiverDays, waiverStatusText, DEFAULT_WAIVER_DAYS, WAIVER_CLOSED_TEXT } from '../src/lib/shared/waiver.js'
import { taiwanToday, addDays } from '../src/lib/shared/taiwanDate.js'

test('isWaiverClosed：解凍日是今天或更早 → 已關閉；之後 → 還能申請；沒有日期 → 不關閉', () => {
  assert.equal(isWaiverClosed(taiwanToday()), true)
  assert.equal(isWaiverClosed(addDays(taiwanToday(), -3)), true)
  assert.equal(isWaiverClosed(addDays(taiwanToday(), 1)), false)
  assert.equal(isWaiverClosed(`${addDays(taiwanToday(), 1)}T00:00:00+00:00`), false)
  assert.equal(isWaiverClosed(null), false)
  assert.ok(WAIVER_CLOSED_TEXT.includes('Waiver'))
})
test('parseWaiverDays：各種輸入格式', () => {
  assert.equal(parseWaiverDays('2 day(s)'), 2)
  assert.equal(parseWaiverDays('0 days'), 0)
  assert.equal(parseWaiverDays('3'), 3)
  assert.equal(parseWaiverDays(5), 5)
  assert.equal(parseWaiverDays(-1), 0)
  assert.equal(parseWaiverDays(2.9), 2)
  assert.equal(parseWaiverDays(null), DEFAULT_WAIVER_DAYS)
  assert.equal(parseWaiverDays('abc'), DEFAULT_WAIVER_DAYS)
})
test('waiverStatusText：各種結果文字', () => {
  assert.equal(waiverStatusText('Success'), '成功')
  assert.equal(waiverStatusText('pending'), '處理中')
  assert.equal(waiverStatusText('Fail (Low Priority)'), '失敗：順位低於其他玩家')
  assert.equal(waiverStatusText('Fail (Eliminated)'), '失敗：隊伍已被淘汰，不能異動')
  assert.equal(waiverStatusText('Fail (Expired)'), '失敗：已過處理日，未被處理')
  assert.equal(waiverStatusText('Fail (Something New)'), '失敗：Something New')
  assert.equal(waiverStatusText('weird'), '失敗：weird')
  assert.equal(waiverStatusText(''), '失敗')
})
