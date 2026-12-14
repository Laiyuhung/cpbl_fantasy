import test from 'node:test'
import assert from 'node:assert/strict'
import { parseTradeDeadline, isTradeDeadlinePassed, isAllowedTradeDeadline, TRADE_DEADLINE_OPTIONS, DEFAULT_TRADE_DEADLINE } from '../src/lib/shared/tradeDeadline.js'

// 同一組輸入也在資料庫函式 trade_deadline_date 上實際執行過，結果完全一致（#130）。
// 規則的「主人」是 SQL（process_accepted_trades／auto_cancel_expired_trades 以它為準），改 JS 或 SQL 任一邊都要同步改這張表。
const CASES = [
  ['August 8, 2027', '2027-08-08'], ['August 08, 2027', '2027-08-08'], ['august 8, 2027', '2027-08-08'], ['AUGUST 8, 2027', '2027-08-08'],
  ['June 13, 2027', '2027-06-13'], ['December 31, 2027', '2027-12-31'], ['  August 8, 2027  ', '2027-08-08'], ['February 29, 2028', '2028-02-29'],
  ['No trade deadline', null], ['', null], [null, null], ['February 30, 2027', null], ['Foo 8, 2027', null], ['August 8 2027', null], ['August 8, 27', null],
]

test('parseTradeDeadline：與 SQL trade_deadline_date 的結果一致', () => {
  for (const [input, expected] of CASES) assert.equal(parseTradeDeadline(input), expected, String(input))
})

test('isTradeDeadlinePassed：截止日當天（台灣時間）還沒過，隔天才過', () => {
  const at = (iso) => Date.parse(iso)
  assert.equal(isTradeDeadlinePassed('August 8, 2027', at('2027-08-08T15:59:59Z')), false) // 台灣 8/8 23:59:59
  assert.equal(isTradeDeadlinePassed('August 8, 2027', at('2027-08-08T16:00:00Z')), true)  // 台灣 8/9 00:00:00
  assert.equal(isTradeDeadlinePassed('August 8, 2027', at('2027-08-07T00:00:00Z')), false)
})

test('isTradeDeadlinePassed：沒有截止日或格式看不懂 → 不算過期', () => {
  const now = Date.parse('2030-01-01T00:00:00Z')
  for (const v of ['No trade deadline', '', null, undefined, 'garbage', 'August 8, 27']) assert.equal(isTradeDeadlinePassed(v, now), false, String(v))
})

test('允許的選項：預設值在選項裡，隨便的字串不行', () => {
  assert.ok(TRADE_DEADLINE_OPTIONS.includes(DEFAULT_TRADE_DEADLINE))
  assert.equal(isAllowedTradeDeadline('August 8, 2027'), true)
  assert.equal(isAllowedTradeDeadline('August 9, 2027'), false)
  assert.equal(isAllowedTradeDeadline(undefined), false)
})
