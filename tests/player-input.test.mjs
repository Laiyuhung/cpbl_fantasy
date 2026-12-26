import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { playerInsertRow } from '../src/lib/shared/playerInput.js'

test('舊 playerslist 欄位轉為 player_list 欄位，且不寫入不存在的 Player_no', () => {
  const row = playerInsertRow({ Name: ' 測試球員 ', Team: '中信兄弟', 原名: '舊名', B_or_P: 'batter', Available: 'V' })
  assert.deepEqual(row, {
    name: '測試球員', team: '中信兄弟', original_name: '舊名',
    batter_or_pitcher: 'batter', identity: 'local', available: true,
    add_date: row.add_date,
  })
  assert.equal(Object.hasOwn(row, 'Player_no'), false)
})

test('目前欄位與無效資料', () => {
  assert.equal(playerInsertRow({ name: 'A', batter_or_pitcher: 'pitcher', available: false }).available, false)
  assert.throws(() => playerInsertRow(null), (e) => e.status === 400)
  assert.throws(() => playerInsertRow({ name: 'A', batter_or_pitcher: 'other' }), (e) => e.status === 400)
  assert.throws(() => playerInsertRow({ name: 'A', batter_or_pitcher: 'batter', Available: 'X' }), (e) => e.status === 400)
  assert.throws(() => playerInsertRow({ name: 'A', batter_or_pitcher: 'batter', identity: 'other' }), (e) => e.status === 400)
})

test('沒帶 add_date：用台灣今天（UTC 12/24 18:30 ＝ 台灣 12/25 02:30）；有帶就用帶的', () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 24, 18, 30) })
  try {
    assert.equal(playerInsertRow({ name: 'A', batter_or_pitcher: 'batter' }).add_date, '2026-12-25')
    assert.equal(playerInsertRow({ name: 'A', batter_or_pitcher: 'batter', add_date: '2026-01-02' }).add_date, '2026-01-02')
  } finally { mock.timers.reset() }
})
