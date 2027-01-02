import test from 'node:test'
import assert from 'node:assert/strict'
import { buildRoundView, entriesFromRoundView, nextEmptyPick, firstRoundFromView, roundOrdersFromView, roundLabel, overallLabel, syntheticPicks } from '../src/lib/shared/offlineDraftRounds.js'

const mk = (n) => Array.from({ length: n }, (_, i) => ({ managerId: `m${i + 1}`, nickname: `T${i + 1}` }))
const picksFor = (teams, rounds, type) => {
  const out = []
  let n = 0
  for (let r = 1; r <= rounds; r++) {
    const order = type === 'snake' && r % 2 === 0 ? [...teams].reverse() : teams
    for (const t of order) out.push({ pickNumber: ++n, round: r, managerId: t.managerId })
  }
  return out
}

test('labels: 輪-順位 與 第 n 順位', () => {
  const v = buildRoundView({ picks: picksFor(mk(6), 4, 'linear'), teams: mk(6), entries: [], rounds: 4 })
  const p = v[1].picks[2]
  assert.equal(roundLabel(p), '2-3')
  assert.equal(overallLabel(p), '第 9 順位')
  assert.equal(roundLabel(v[3].picks[5]), '4-6')
})

test('10 輪不補零', () => {
  const v = buildRoundView({ picks: picksFor(mk(3), 10, 'linear'), teams: mk(3), entries: [], rounds: 10 })
  assert.equal(roundLabel(v[9].picks[2]), '10-3')
})

for (const teams of [2, 3, 6, 10]) for (const rounds of [1, 4, 20]) for (const type of ['snake', 'linear']) {
  test(`view ${type} ${teams}隊 ${rounds}輪`, () => {
    const t = mk(teams)
    const picks = picksFor(t, rounds, type).reverse() // 輸入順序不拘
    const v = buildRoundView({ picks, teams: t, entries: [], rounds })
    assert.equal(v.length, rounds)
    let n = 0
    v.forEach((r, ri) => {
      assert.equal(r.size, teams)
      r.picks.forEach((p, i) => { assert.equal(p.pickNumber, ++n); assert.equal(p.indexInRound, i + 1); assert.equal(p.slot, ri + 1) })
    })
  })
}

test('盟主決定：每輪順序不同，slot 依實際順位', () => {
  const t = mk(3)
  const picks = [[ 'm2', 'm1', 'm3' ], [ 'm3', 'm3x', 'm1' ]].map((o, ri) => o).length && [
    { pickNumber: 1, round: 1, managerId: 'm2' }, { pickNumber: 2, round: 1, managerId: 'm1' }, { pickNumber: 3, round: 1, managerId: 'm3' },
    { pickNumber: 4, round: 2, managerId: 'm3' }, { pickNumber: 5, round: 2, managerId: 'm2' }, { pickNumber: 6, round: 2, managerId: 'm1' },
  ]
  const v = buildRoundView({ picks, teams: t, entries: [{ managerId: 'm2', slot: 2, playerId: 'p' }], rounds: 2 })
  assert.deepEqual(roundOrdersFromView(v), [['m2', 'm1', 'm3'], ['m3', 'm2', 'm1']])
  assert.equal(v[1].picks[1].playerId, 'p')
  assert.equal(v[1].filled, 1)
  assert.deepEqual(firstRoundFromView(v).map((x) => x.manager_id), ['m2', 'm1', 'm3'])
  assert.equal(nextEmptyPick(v, 'm2').pickNumber, 1)
  assert.equal(nextEmptyPick(v, 'm2').round, 1)
})

test('entries 往返與缺資料', () => {
  const t = mk(2)
  const entries = [{ managerId: 'm1', slot: 1, playerId: 'a' }, { managerId: 'm2', slot: 2, playerId: 'b' }]
  const v = buildRoundView({ picks: picksFor(t, 2, 'snake'), teams: t, entries, rounds: 2 })
  assert.deepEqual(entriesFromRoundView(v).sort((a, b) => a.managerId.localeCompare(b.managerId)), entries)
  assert.equal(nextEmptyPick(buildRoundView({ picks: picksFor(t, 1, 'linear'), teams: t, entries: [{ managerId: 'm1', slot: 1, playerId: 'a' }], rounds: 1 }), 'm1'), null)
  assert.deepEqual(buildRoundView({ picks: null, teams: t, entries: null, rounds: 2 }), [])
  assert.equal(syntheticPicks(t, 3).length, 6)
})
