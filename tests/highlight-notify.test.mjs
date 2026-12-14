import test from 'node:test'
import assert from 'node:assert/strict'
import { notifyHighlights } from '../src/lib/server/highlightNotify.js'

// #230：每輪的通知一次寫入（notify_many），已存在的 dedupe_key 不再重送；不再逐筆呼叫 notify_one。
const box = { season: 2027, kind_code: 'A', game_no: 5, game_date: new Date().toISOString().slice(0, 10),
  data: { away: { teamName: '樂天桃猿' }, home: { teamName: '統一7-ELEVEn獅' },
    pitchers: [{ visitingHomeType: 1, name: '王投手', strikeouts: 8 }],
    batters: [{ visitingHomeType: 2, name: '李打者', home_runs: 1 }] } }
const players = [{ player_id: 'p1', name: '王投手', team: '樂天桃猿' }, { player_id: 'p2', name: '李打者', team: '統一獅' }]
const held = [{ league_id: 'L1', manager_id: 'm1', player_id: 'p1' }, { league_id: 'L2', manager_id: 'm2', player_id: 'p1' }, { league_id: 'L1', manager_id: 'm3', player_id: 'p2' }]

function fake({ existing = [] } = {}) {
  const calls = { rpc: [], tables: [] }
  const tables = { cpbl_game_boxscores: [box], player_list: players, league_roster_positions: held, league_settings: [{ league_id: 'L1', league_name: '甲' }, { league_id: 'L2', league_name: '乙' }],
    notifications: existing.map((k) => ({ dedupe_key: k })) }
  return { calls, from: (t) => { calls.tables.push(t); const q = { select: () => q, eq: () => q, in: () => q, then: (r) => Promise.resolve({ data: tables[t] || [], error: null }).then(r) }; return q },
    rpc: async (name, args) => { calls.rpc.push({ name, args }); return { data: args.p_rows.length, error: null } } }
}

test('所有持有人的通知只呼叫一次 notify_many，不呼叫 notify_one', async () => {
  const db = fake()
  const r = await notifyHighlights(db, [{ season: 2027, kindCode: 'A', gameNo: 5 }])
  assert.equal(db.calls.rpc.length, 1)
  assert.equal(db.calls.rpc[0].name, 'notify_many')
  const rows = db.calls.rpc[0].args.p_rows
  assert.equal(rows.length, 3)
  assert.equal(r.notified, 3)
  assert.ok(rows.every((x) => x.kind === 'highlight' && x.dedupe.startsWith('hl:') && x.link.startsWith('/league/')))
  assert.match(rows.find((x) => x.manager === 'm1').title, /^甲：王投手 三振達 7 次$/)
})
test('已經存在的 dedupe_key 不再送；全部都存在就完全不呼叫寫入', async () => {
  const first = fake(); await notifyHighlights(first, [{ season: 2027, kindCode: 'A', gameNo: 5 }])
  const keys = first.calls.rpc[0].args.p_rows.map((x) => x.dedupe)
  const some = fake({ existing: keys.slice(0, 2) })
  await notifyHighlights(some, [{ season: 2027, kindCode: 'A', gameNo: 5 }])
  assert.equal(some.calls.rpc[0].args.p_rows.length, 1)
  const all = fake({ existing: keys })
  const r = await notifyHighlights(all, [{ season: 2027, kindCode: 'A', gameNo: 5 }])
  assert.equal(all.calls.rpc.length, 0); assert.equal(r.notified, 0)
})
