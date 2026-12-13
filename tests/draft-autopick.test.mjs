import test from 'node:test'
import assert from 'node:assert/strict'
import { pickBestAvailable } from '../src/lib/server/draftAutoPick.js'

const players = (...ids) => ids.map((player_id) => ({ player_id }))

test('排名最前面的「還能選」的球員被選中（已被排除的跳過）', async () => {
  const id = await pickBestAvailable({
    validPlayers: players('b', 'c', 'd'),
    getRankings: async () => players('a', 'x', 'c', 'b'), // a、x 已不能選
  })
  assert.equal(id, 'c')
})
test('沒有可選球員 → null（不呼叫排名）', async () => {
  let called = false
  assert.equal(await pickBestAvailable({ validPlayers: [], getRankings: async () => { called = true; return [] } }), null)
  assert.equal(called, false)
})
test('排名出錯／空／全都不在名單內 → 隨機挑一位可選球員，並通知 onError（出錯時）', async () => {
  const errs = []
  const valid = players('p1', 'p2', 'p3')
  assert.equal(await pickBestAvailable({ validPlayers: valid, getRankings: async () => { throw new Error('boom') }, random: () => 0.5, onError: (e) => errs.push(e.message) }), 'p2')
  assert.deepEqual(errs, ['boom'])
  assert.equal(await pickBestAvailable({ validPlayers: valid, getRankings: async () => [], random: () => 0.99 }), 'p3')
  assert.equal(await pickBestAvailable({ validPlayers: valid, getRankings: async () => players('zz'), random: () => 0 }), 'p1')
  assert.equal(await pickBestAvailable({ validPlayers: valid, getRankings: async () => null, random: () => 0 }), 'p1')
})
test('排名逾時 → 走隨機，不會一直卡住選秀', async () => {
  const t0 = Date.now()
  const id = await pickBestAvailable({
    validPlayers: players('p1', 'p2'),
    getRankings: () => new Promise(() => {}), // 永遠不回
    timeoutMs: 30, random: () => 0, onError: () => {},
  })
  assert.equal(id, 'p1')
  assert.ok(Date.now() - t0 < 1000)
})
