import test from 'node:test'
import assert from 'node:assert/strict'

const { applyTeamLineup } = await import('../src/lib/server/domains/adminCpbl/lineupSync.js')
const { registerFromRows } = await import('../src/lib/server/domains/adminCpbl/cpblTransSync.js')

// 通用的假查詢：每個 from(table) 回傳 builder，select/eq/in/... 都回自己，await 時回傳 results[table]
function fakeDb({ results = {}, rpcResult = { data: { ok: true }, error: null }, upsertResult } = {}) {
  const calls = { rpc: [], upsert: [], insert: [], delete: [] }
  const from = (table) => {
    const b = {
      select: () => b, eq: () => b, in: () => b, limit: () => b, order: () => b,
      maybeSingle: async () => ({ data: results[table + ':single'] ?? null, error: null }),
      upsert: (row, opts) => { calls.upsert.push({ table, row, opts }); return { select: async () => upsertResult ?? { data: [{ id: 'x' }], error: null } } },
      insert: (row) => { calls.insert.push({ table, row }); return Promise.resolve({ error: null }) },
      delete: () => { calls.delete.push({ table }); return b },
      then: (res, rej) => Promise.resolve(results[table] ?? { data: [], error: null }).then(res, rej),
    }
    return b
  }
  return { from, rpc: async (name, args) => { calls.rpc.push({ name, args }); return rpcResult }, calls }
}

const lineup = Array.from({ length: 9 }, (_, i) => ({ no: i + 1, name: `球員${i + 1}`, playerCode: null, pos: null }))
const players = lineup.map((l) => ({ player_id: `p${l.no}`, name: l.name, original_name: '' }))

test('即時同步寫先發打序：用 replace_starting_lineup 一次完成，不再單獨 delete／insert', async () => {
  const db = fakeDb()
  const r = await applyTeamLineup(db, { date: '2026-12-14', gameNo: 3, team: '統一獅', lineup, onlyGame: true, firstGameOfTeam: true }, players)
  assert.equal(r.status, 'inserted')
  assert.equal(db.calls.rpc.length, 1)
  const { name, args } = db.calls.rpc[0]
  assert.equal(name, 'replace_starting_lineup')
  assert.equal(args.p_game_no, 3)
  assert.equal(args.p_source, 'auto')
  assert.equal(args.p_include_legacy, true)
  assert.equal(args.p_rows.length, 9)
  assert.deepEqual(args.p_rows[0], { batting_no: 1, player_id: 'p1' })
  assert.equal(db.calls.delete.length, 0)
  assert.equal(db.calls.insert.filter((c) => c.table === 'starting_lineup').length, 0)
})

test('replace_starting_lineup 失敗時往上丟，不當作寫入成功', async () => {
  const db = fakeDb({ rpcResult: { data: null, error: new Error('db down') } })
  await assert.rejects(() => applyTeamLineup(db, { date: '2026-12-14', gameNo: 3, team: '統一獅', lineup, onlyGame: true }, players), /db down/)
  const db2 = fakeDb({ rpcResult: { data: { ok: false, error: '來源只能是 manual 或 auto' }, error: null } })
  await assert.rejects(() => applyTeamLineup(db2, { date: '2026-12-14', gameNo: 3, team: '統一獅', lineup, onlyGame: true }, players), /來源只能/)
})

test('自動登錄升降：upsert 帶 ignoreDuplicates，撞到唯一索引（別人先寫了）算 existing 不算 inserted', async () => {
  const scraped = [{ date: '2026-12-14', player: '王小明', team: '統一獅', reason: '升一軍' }]
  const results = { player_list: { data: [{ player_id: 'pid1', name: '王小明', team: '統一獅' }], error: null }, real_life_transactions: { data: [], error: null } }
  const db = fakeDb({ results, upsertResult: { data: [], error: null } })
  const out = await registerFromRows(db, scraped, { apply: true })
  assert.equal(db.calls.upsert.length, 1)
  assert.deepEqual(db.calls.upsert[0].opts, { onConflict: 'player_id,transaction_date,transaction_type', ignoreDuplicates: true })
  assert.equal(out.inserted, 0)
  assert.equal(out.existing, 1)

  const db2 = fakeDb({ results, upsertResult: { data: [{ id: 'new' }], error: null } })
  const out2 = await registerFromRows(db2, scraped, { apply: true })
  assert.equal(out2.inserted, 1)
})

test('升降登錄：球員名單與狀態整批查，不是每列各查；比對規則（先名字＋球隊、再只比名字）不變', async () => {
  const queries = []
  const results = {
    player_list: { data: [{ player_id: 'a1', name: '甲', team: '統一獅' }, { player_id: 'a2', name: '甲', team: '樂天桃猿' }, { player_id: 'b1', name: '乙', team: '富邦悍將' }], error: null },
    real_life_transactions: { data: [], error: null },
    real_life_player_status: { data: [{ player_id: 'a2', status: 'MAJOR' }], error: null },
  }
  const base = fakeDb({ results })
  const db = { ...base, from: (t) => { queries.push(t); return base.from(t) } }
  const scraped = [
    { date: '2026-12-14', player: '甲', team: '樂天桃猿', reason: '升一軍' },
    { date: '2026-12-14', player: '乙', team: '統一獅', reason: '升一軍' },
    { date: '2026-12-14', player: '丙', team: '統一獅', reason: '升一軍' },
    { date: '2026-12-14', player: '甲', team: '統一獅', reason: '亂寫' },
  ]
  const out = await registerFromRows(db, scraped, { apply: true })
  const by = Object.fromEntries(out.rows.map((r) => [r.player + r.reason, r]))
  assert.equal(by['甲升一軍'].status, 'inserted')
  assert.equal(by['乙升一軍'].status, 'inserted')
  assert.match(by['乙升一軍'].note, /改用不限球隊/)
  assert.equal(by['丙升一軍'].status, 'unmatched')
  assert.equal(by['甲亂寫'].status, 'unknown')
  const notes = base.calls.upsert.map((u) => u.row.notes)
  assert.match(notes[0] + notes[1], /PREV:MAJOR/)
  assert.equal(queries.filter((t) => t === 'player_list').length, 1)
  assert.equal(queries.filter((t) => t === 'real_life_player_status').length, 1)
})
