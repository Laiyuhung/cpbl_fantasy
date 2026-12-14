import test from 'node:test'
import assert from 'node:assert/strict'
import { syncRosterForward } from '../src/lib/server/rosterSync.js'

// league_roster_positions 專用的記憶體假 client（只實作 syncRosterForward 用到的篩選）
function fakeRoster(rows) {
  const from = () => {
    let mode = 'select', filters = [], orders = [], lim = null, payload = null
    const q = {
      select() { return q },
      eq(c, v) { filters.push((r) => r[c] === v); return q },
      gt(c, v) { filters.push((r) => r[c] > v); return q },
      neq(c, v) { filters.push((r) => r[c] !== v); return q },
      in(c, vs) { filters.push((r) => vs.includes(r[c])); return q },
      not(c, op, v) {
        assert.equal(op, 'in')
        const set = v.replace(/[()]/g, '').split(',').filter(Boolean)
        filters.push((r) => !set.includes(String(r[c])))
        return q
      },
      order(c, o = {}) { orders.push([c, o.ascending !== false]); return q },
      limit(n) { lim = n; return q },
      update(p) { mode = 'update'; payload = p; return q },
      then(res, rej) {
        const hit = rows.filter((r) => filters.every((f) => f(r)))
        if (mode === 'update') { hit.forEach((r) => Object.assign(r, payload)); return Promise.resolve({ data: null, error: null }).then(res, rej) }
        let out = hit.map((r) => ({ ...r }))
        for (const [c, asc] of orders) out.sort((a, b) => (a[c] < b[c] ? -1 : 1) * (asc ? 1 : -1))
        if (lim !== null) out = out.slice(0, lim)
        return Promise.resolve({ data: out, error: null }).then(res, rej)
      },
    }
    return q
  }
  return { from }
}

const L = 'L1', M = 'M1'
const row = (game_date, player_id, position, manager_id = M, league_id = L) => ({ league_id, manager_id, game_date, player_id, position })
const posOf = (rows, date) => Object.fromEntries(rows.filter((r) => r.game_date === date && r.manager_id === M).map((r) => [r.player_id, r.position]))

test('來源日的守位覆蓋到之後每一天', async () => {
  const rows = [
    row('2027-05-01', 'a', 'C'), row('2027-05-01', 'b', 'BN'),
    row('2027-05-02', 'a', 'BN'), row('2027-05-02', 'b', 'C'),
    row('2027-05-03', 'a', 'BN'), row('2027-05-03', 'b', 'C'),
  ]
  const r = await syncRosterForward(fakeRoster(rows), { leagueId: L, managerId: M, fromDate: '2027-05-01' })
  assert.deepEqual(r, { sourceDate: '2027-05-01', positions: 2 })
  for (const d of ['2027-05-02', '2027-05-03']) assert.deepEqual(posOf(rows, d), { a: 'C', b: 'BN' })
  assert.deepEqual(posOf(rows, '2027-05-01'), { a: 'C', b: 'BN' }, '來源日本身不動')
})

test('只存在於未來日期、來源日沒有的球員一律放 BN', async () => {
  const rows = [
    row('2027-05-01', 'a', 'C'),
    row('2027-05-02', 'a', 'C'), row('2027-05-02', 'x', '1B'), // x 之後才加入
  ]
  await syncRosterForward(fakeRoster(rows), { leagueId: L, managerId: M, fromDate: '2027-05-01' })
  assert.deepEqual(posOf(rows, '2027-05-02'), { a: 'C', x: 'BN' })
})

test('來源日沒有陣容 → 改用之後最近一天；之後也沒有 → 什麼都不做', async () => {
  const rows = [row('2027-05-03', 'a', 'C'), row('2027-05-03', 'b', 'BN'), row('2027-05-04', 'a', 'BN'), row('2027-05-04', 'b', 'C')]
  const r = await syncRosterForward(fakeRoster(rows), { leagueId: L, managerId: M, fromDate: '2027-05-01' })
  assert.deepEqual(r, { sourceDate: '2027-05-03', positions: 2 })
  assert.deepEqual(posOf(rows, '2027-05-04'), { a: 'C', b: 'BN' })
  const none = await syncRosterForward(fakeRoster([]), { leagueId: L, managerId: M, fromDate: '2027-05-01' })
  assert.deepEqual(none, { sourceDate: null, positions: 0 })
})

test('不影響其他經理人與其他聯盟', async () => {
  const rows = [
    row('2027-05-01', 'a', 'C'), row('2027-05-02', 'a', 'BN'),
    row('2027-05-02', 'a', 'BN', 'OTHER'), row('2027-05-02', 'a', 'BN', M, 'L2'),
  ]
  await syncRosterForward(fakeRoster(rows), { leagueId: L, managerId: M, fromDate: '2027-05-01' })
  assert.equal(rows[1].position, 'C')
  assert.equal(rows[2].position, 'BN')
  assert.equal(rows[3].position, 'BN')
})

test('已經在正確守位的資料列不重寫；資料庫錯誤會丟出來', async () => {
  const rows = [row('2027-05-01', 'a', 'C'), row('2027-05-02', 'a', 'C')]
  const r = await syncRosterForward(fakeRoster(rows), { leagueId: L, managerId: M, fromDate: '2027-05-01' })
  assert.equal(r.positions, 1)
  const broken = { from: () => ({ select() { return this }, eq() { return this }, then: (res) => Promise.resolve({ data: null, error: new Error('boom') }).then(res) }) }
  await assert.rejects(() => syncRosterForward(broken, { leagueId: L, managerId: M, fromDate: '2027-05-01' }), /boom/)
})
