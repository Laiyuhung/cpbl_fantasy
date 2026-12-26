import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { expectedTradeExecution, rejectTimeToHours, formatTaiwanDateTime } from '../src/lib/shared/tradeExecTime.js'

// #453：交易視窗的「預計執行時間」不能寫死 48 小時，要依 process_at／否決期限（1、2、3 天）。
const ACCEPTED = '2026-12-24T18:30:00.000Z' // 台灣 12/25 02:30
const hoursLater = (iso, h) => new Date(new Date(iso).getTime() + h * 3600 * 1000).toISOString()
const base = { status: 'accepted', tradeReview: 'League votes', acceptedAt: ACCEPTED }

test('rejectTimeToHours：1／2／3 days → 24／48／72；沒設定或格式不認得 → null', () => {
  assert.equal(rejectTimeToHours('1 day'), 24)
  assert.equal(rejectTimeToHours('2 days'), 48)
  assert.equal(rejectTimeToHours('3 days'), 72)
  for (const v of [null, undefined, '', 'tomorrow', 'No review']) assert.equal(rejectTimeToHours(v), null, String(v))
})

test('有 process_at：以它為準，不管否決期限設定是多少（不再是 accepted_at ＋ 48 小時）', () => {
  const processAt = hoursLater(ACCEPTED, 24)
  assert.equal(expectedTradeExecution({ ...base, processAt, rejectTime: '3 days' }).toISOString(), processAt)
  const processAt3 = hoursLater(ACCEPTED, 72)
  assert.equal(expectedTradeExecution({ ...base, processAt: processAt3, rejectTime: '1 day' }).toISOString(), processAt3)
})

test('沒有 process_at（舊資料）：accepted_at ＋ 否決期限天數（1／2／3 天各自不同）', () => {
  for (const [rejectTime, h] of [['1 day', 24], ['2 days', 48], ['3 days', 72]]) {
    assert.equal(expectedTradeExecution({ ...base, rejectTime }).toISOString(), hoursLater(ACCEPTED, h), rejectTime)
  }
})

test('不該顯示的情形都回 null：不審核、狀態不是 accepted、資料不足或格式錯誤', () => {
  const processAt = hoursLater(ACCEPTED, 48)
  assert.equal(expectedTradeExecution({ ...base, processAt, tradeReview: 'No review' }), null)
  for (const status of ['pending', 'rejected', 'cancelled', 'canceled', 'completed', 'vetoed', undefined]) {
    assert.equal(expectedTradeExecution({ ...base, status, processAt }), null, String(status))
  }
  assert.equal(expectedTradeExecution({ ...base, rejectTime: undefined }), null, '沒有 process_at 也沒有否決期限')
  assert.equal(expectedTradeExecution({ ...base, acceptedAt: null, rejectTime: '2 days' }), null)
  assert.equal(expectedTradeExecution({ ...base, processAt: 'not a date', acceptedAt: 'also bad', rejectTime: '2 days' }), null)
  assert.equal(expectedTradeExecution(), null)
})

test('process_at 無效時退回 accepted_at ＋ 否決期限', () => {
  assert.equal(expectedTradeExecution({ ...base, processAt: 'bad', rejectTime: '1 day' }).toISOString(), hoursLater(ACCEPTED, 24))
})

test('formatTaiwanDateTime：固定用台灣時間（UTC 12/24 18:30 → 台灣 12/25 02:30，跨日）；無效日期回空字串', () => {
  const out = formatTaiwanDateTime(ACCEPTED)
  assert.match(out, /2026\/12\/25/)
  assert.match(out, /02:30:00/)
  assert.equal(formatTaiwanDateTime('nope'), '')
  assert.equal(formatTaiwanDateTime(null), '')
})

test('MyTradesModal 用共用函式顯示預計執行時間，不再寫死 48 小時', () => {
  const src = readFileSync(new URL('../src/components/MyTradesModal.js', import.meta.url), 'utf8')
  assert.match(src, /expectedTradeExecution\(/)
  assert.match(src, /formatTaiwanDateTime\(/)
  assert.doesNotMatch(src, /accepted_at\)\.getTime\(\)\s*\+\s*48/)
})
