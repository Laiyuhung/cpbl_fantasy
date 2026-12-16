import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb, quiet } from './fake-postgrest.mjs'

// #315：加人流程搬進 roster 領域（addDrop.js，查表在 repo.js）後，用假資料庫跑一次，確認判斷與送給 add_drop_player 的參數不變
const db = installFakeDb()
after(() => db.restore())
const { addDrop, addPlayer } = await import('../src/lib/server/domains/roster/index.js')
const { taiwanToday, addTaiwanDays } = await import('../src/lib/shared/taiwanDate.js')

const L = '00000000-0000-4000-8000-0000000000aa'
const M = '00000000-0000-4000-8000-0000000000bb'
const ADD = '00000000-0000-4000-8000-000000000001'
const DROP = '00000000-0000-4000-8000-000000000002'
const OTHER = '00000000-0000-4000-8000-000000000003'

function setup({ roster = [DROP, OTHER], status = 'MAJOR', rosterPositions = { C: 1, BN: 3, NA: 1 } } = {}) {
  const today = taiwanToday()
  db.tables = {
    league_settings: [{ league_id: L, roster_positions: rosterPositions, waiver_players_unfreeze_time: '2 days', max_acquisitions_per_week: 'No maximum', allow_injured_to_injury_slot: 'Yes', lock_eliminated_teams: false, foreigner_on_team_limit: null, foreigner_active_limit: null }],
    player_list: [{ player_id: ADD, name: '新人', team: '中信兄弟', identity: 'local' }, { player_id: DROP, name: '舊人', team: '樂天桃猿', identity: 'local' }],
    real_life_player_status: [{ player_id: ADD, status }],
    league_player_ownership: [{ id: 'o1', league_id: L, manager_id: M, player_id: DROP, status: 'On Team', acquired_at: '2026-01-01T00:00:00Z' }],
    league_roster_positions: roster.map((p) => ({ league_id: L, manager_id: M, player_id: p, position: 'BN', game_date: today, player: { identity: 'local' } })),
    league_schedule: [],
  }
  db.rpc = { add_drop_player: (args) => { db.lastRpc = args; return { ok: true, slot: args.p_slot } } }
  db.lastRpc = null
  db.calls.length = 0
}

test('只加不丟：一般球員進 BN，丟人欄位都是 null；沒有賽程時 p_end 為 null', async () => {
  setup()
  const res = await addPlayer({ leagueId: L, managerId: M, playerId: ADD })
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { success: true, slot: 'BN' })
  const a = db.lastRpc
  assert.equal(a.p_league_id, L)
  assert.equal(a.p_manager_id, M)
  assert.equal(a.p_add_player_id, ADD)
  assert.equal(a.p_drop_player_id, null)
  assert.equal(a.p_drop_mode, null)
  assert.equal(a.p_off_waiver, null)
  assert.equal(a.p_slot, 'BN')
  assert.equal(a.p_start, taiwanToday())
  assert.equal(a.p_end, null)
  assert.equal(a.p_today, taiwanToday())
})

test('加人附帶丟人：非當天取得的球員進 Waiver，解凍日＝今天＋天數＋1；未指定格位時 NA 資格球員進 NA', async () => {
  setup({ status: 'MINOR' })
  const res = await addDrop({ leagueId: L, managerId: M, addPlayerId: ADD, dropPlayerId: DROP })
  assert.deepEqual(await res.json(), { success: true, slot: 'NA' })
  const a = db.lastRpc
  assert.equal(a.p_drop_player_id, DROP)
  assert.equal(a.p_drop_mode, 'waiver')
  assert.equal(a.p_off_waiver, addTaiwanDays(new Date(), 3))
  assert.equal(a.p_slot, 'NA')
})

test('名單已滿 → 400，不呼叫 add_drop_player', async () => {
  setup({ rosterPositions: { C: 1, BN: 1 } })
  const res = await addDrop({ leagueId: L, managerId: M, addPlayerId: ADD })
  assert.equal(res.status, 400)
  assert.match((await res.json()).error, /球員總數已超過上限（3\/2）/)
  assert.equal(db.lastRpc, null)
})

test('查不到要丟棄的球員、或球員不在自己名單 → 400', async () => {
  setup()
  db.tables.player_list = db.tables.player_list.filter((p) => p.player_id !== DROP)
  let res = await addDrop({ leagueId: L, managerId: M, addPlayerId: ADD, dropPlayerId: DROP })
  assert.equal(res.status, 400)
  assert.equal((await res.json()).error, '找不到要丟棄的球員')

  setup()
  db.tables.league_player_ownership = []
  res = await addDrop({ leagueId: L, managerId: M, addPlayerId: ADD, dropPlayerId: DROP })
  assert.equal(res.status, 400)
  assert.equal((await res.json()).error, '要釋出的球員不在你的名單裡')
  assert.equal(db.lastRpc, null)
})

test('資料庫函式回 ok:false → 照它的狀態碼與訊息回傳；資料庫錯誤 → 500', async () => {
  setup()
  db.rpc.add_drop_player = () => ({ ok: false, status: 409, error: '球員已被其他隊伍加入' })
  let res = await addPlayer({ leagueId: L, managerId: M, playerId: ADD })
  assert.equal(res.status, 409)
  assert.equal((await res.json()).error, '球員已被其他隊伍加入')

  setup()
  db.tables.league_player_ownership = 'ERROR'
  res = await quiet(() => addDrop({ leagueId: L, managerId: M, addPlayerId: ADD, dropPlayerId: DROP }))
  assert.equal(res.status, 500)
})
