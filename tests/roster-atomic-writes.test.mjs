// #382：只丟人、加人、名單移動的寫入全部走資料庫函式（單一交易）；冪等鍵與上限會傳給資料庫；錯誤與舊版相容的處理。
// 資料庫的 all-or-nothing 行為本身由 scripts/atomicity-382（故障注入／併發測試，對隔離的 schema 跑）驗證；
// 這裡確認「service 真的只經由那些函式寫入」，以及冪等鍵、上限、錯誤對應與退回舊呼叫方式。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb } from './fake-postgrest.mjs'

const db = installFakeDb()
after(() => db.restore())
const { addDrop, addPlayer, dropPlayer, moveRoster } = await import('../src/lib/server/domains/roster/index.js')
const { taiwanToday, addTaiwanDays } = await import('../src/lib/shared/taiwanDate.js')

const L = '00000000-0000-4000-8000-0000000000aa'
const M = '00000000-0000-4000-8000-0000000000bb'
const OTHER = '00000000-0000-4000-8000-0000000000cc'
const ADD = '00000000-0000-4000-8000-000000000001'
const DROP = '00000000-0000-4000-8000-000000000002'
const REQ = '00000000-0000-4000-8000-0000000000dd'
const RPC_NAMES = new Set(['drop_player', 'add_drop_player', 'roster_move'])

const rpcCalls = (name) => db.calls.filter((c) => RPC_NAMES.has(c.table) && (!name || c.table === name))
const tableWrites = () => db.calls.filter((c) => !RPC_NAMES.has(c.table) && c.method !== 'GET' && c.method !== 'HEAD')

function setup({ owner = M, acquired = '2020-01-01T00:00:00Z', rosterPositions = { C: 1, BN: 2, NA: 1 }, foreignOnTeam = 2, foreignActive = 1 } = {}) {
  const today = taiwanToday()
  db.tables = {
    league_settings: [{ league_id: L, roster_positions: rosterPositions, waiver_players_unfreeze_time: '2 days', max_acquisitions_per_week: 'No maximum', allow_injured_to_injury_slot: 'No', lock_eliminated_teams: false, foreigner_on_team_limit: foreignOnTeam, foreigner_active_limit: foreignActive }],
    player_list: [{ player_id: ADD, name: '新人', team: '中信兄弟', identity: 'local' }, { player_id: DROP, name: '舊人', team: '樂天桃猿', identity: 'local' }],
    real_life_player_status: [{ player_id: ADD, status: 'MAJOR' }],
    league_player_ownership: [{ id: 'o1', league_id: L, manager_id: owner, player_id: DROP, status: owner ? 'On Team' : 'Waiver', acquired_at: acquired }],
    league_roster_positions: [{ league_id: L, manager_id: M, player_id: DROP, position: 'BN', game_date: today, player: { identity: 'local', name: '舊人', batter_or_pitcher: 'batter' } }],
    league_schedule: [],
  }
  db.rpc = {}
  db.calls.length = 0
}

// ── 只丟人 ──
test('只丟人：只呼叫 drop_player 一次，不直接寫任何資料表（#382）', async () => {
  setup()
  db.rpc.drop_player = () => ({ ok: true, action: 'waiver' })
  const r = await dropPlayer({ leagueId: L, managerId: M, playerId: DROP, requestId: REQ })
  assert.equal(r.action, 'waiver')
  assert.deepEqual(tableWrites(), [], '丟人流程不能再直接寫入資料表（刪名單、刪持有、記異動都在資料庫函式裡）')
  assert.equal(rpcCalls().length, 1)
  const a = rpcCalls('drop_player')[0].body
  assert.equal(a.p_request_id, REQ, '前端的 request id 要原樣傳給資料庫當冪等鍵')
  assert.equal(a.p_drop_mode, 'waiver')
  assert.equal(a.p_off_waiver, addTaiwanDays(new Date(), 3), '解凍日＝今天＋Waiver 天數＋1')
  assert.equal(a.p_today, taiwanToday())
})

test('只丟人：同日加入又釋出 → delete 模式、不帶解凍日；沒帶 request id 時伺服器自己產生', async () => {
  setup({ acquired: new Date().toISOString() })
  db.rpc.drop_player = () => ({ ok: true, action: 'delete' })
  const r = await dropPlayer({ leagueId: L, managerId: M, playerId: DROP })
  assert.equal(r.action, 'deleted')
  const a = rpcCalls('drop_player')[0].body
  assert.equal(a.p_drop_mode, 'delete')
  assert.equal(a.p_off_waiver, null)
  assert.match(a.p_request_id, /^[0-9a-f-]{36}$/)
})

test('重送（提交後回應遺失）：球員已不是自己的但帶了 request id → 交給資料庫用冪等鍵判斷，回「已完成」', async () => {
  setup({ owner: null })
  db.rpc.drop_player = () => ({ ok: true, replayed: true, action: 'waiver' })
  const r = await dropPlayer({ leagueId: L, managerId: M, playerId: DROP, requestId: REQ })
  assert.equal(r.replayed, true)
  assert.equal(rpcCalls('drop_player').length, 1)
  assert.deepEqual(tableWrites(), [])
})

test('重送（waiver 丟人）：回報資料庫給的解凍日，不是這次重新算的', async () => {
  setup({ owner: null })
  db.rpc.drop_player = () => ({ ok: true, replayed: true, action: 'waiver', off_waiver: '2026-12-20' })
  const r = await dropPlayer({ leagueId: L, managerId: M, playerId: DROP, requestId: REQ })
  assert.equal(r.action, 'waiver')
  assert.equal(r.off_waiver, '2026-12-20')
  assert.equal(r.replayed, true)
})

test('只丟人重送：隊伍在重送前被淘汰 → 已完成的 request id 仍回 replayed；沒做過的動作照樣 403', async () => {
  setup({ owner: null })
  db.tables.league_settings[0].lock_eliminated_teams = 'Yes'
  db.tables.league_playoff_eliminated = [{ league_id: L, manager_id: M, eliminated: true }]
  db.tables.transactions = [{ transaction_id: 't1', league_id: L, manager_id: M, player_id: DROP, transaction_type: 'DROP', trade_group_id: REQ }]
  db.rpc.drop_player = () => ({ ok: true, replayed: true, action: 'waiver', off_waiver: '2026-12-20' })
  const r = await dropPlayer({ leagueId: L, managerId: M, playerId: DROP, requestId: REQ })
  assert.equal(r.replayed, true, '已成功的重送不能因為重送前被標淘汰而回 403')
  assert.equal(rpcCalls('drop_player').length, 1)
  // 同一隊伍、沒有成功紀錄的 request id → 仍然擋下
  await assert.rejects(() => dropPlayer({ leagueId: L, managerId: M, playerId: DROP, requestId: '00000000-0000-4000-8000-0000000000ee' }), (e) => e.status === 403)
  // 沒帶 request id → 擋下
  await assert.rejects(() => dropPlayer({ leagueId: L, managerId: M, playerId: DROP }), (e) => e.status === 403)
})

test('重送：已經 delete 掉（持有紀錄不見了）但帶 request id → 也交給資料庫判斷，不直接 404', async () => {
  setup()
  db.tables.league_player_ownership = []
  db.rpc.drop_player = () => ({ ok: true, replayed: true, action: 'delete' })
  const r = await dropPlayer({ leagueId: L, managerId: M, playerId: DROP, requestId: REQ })
  assert.equal(r.replayed, true)
})

test('沒帶 request id：球員不是自己的 → 403、沒有這位球員 → 404，不呼叫資料庫函式（和以前一樣）', async () => {
  setup({ owner: OTHER })
  await assert.rejects(() => dropPlayer({ leagueId: L, managerId: M, playerId: DROP }), (e) => e.status === 403)
  setup(); db.tables.league_player_ownership = []
  await assert.rejects(() => dropPlayer({ leagueId: L, managerId: M, playerId: DROP }), (e) => e.status === 404)
  assert.equal(rpcCalls().length, 0)
})

test('資料庫函式回業務錯誤 → 同樣的狀態碼與訊息；函式本身出錯（逾時）→ 500，不假裝成功', async () => {
  setup()
  db.rpc.drop_player = () => ({ ok: false, status: 403, error: '這位球員不是你的' })
  await assert.rejects(() => dropPlayer({ leagueId: L, managerId: M, playerId: DROP, requestId: REQ }), (e) => e.status === 403 && /不是你的/.test(e.message))
  setup()
  db.rpc.drop_player = () => ({ __error: { code: '57014', message: 'canceling statement due to statement timeout' }, status: 500 })
  await assert.rejects(() => dropPlayer({ leagueId: L, managerId: M, playerId: DROP, requestId: REQ }), (e) => e.status === 500)
})

// ── 加人 ──
test('加人：request id 當成冪等鍵傳給 add_drop_player，並附上上限（資料庫在鎖內重新檢查）', async () => {
  setup()
  db.rpc.add_drop_player = () => ({ ok: true, slot: 'BN' })
  const res = await addPlayer({ leagueId: L, managerId: M, playerId: ADD, position: 'BN', requestId: REQ })
  assert.equal(res.status, 200)
  const a = rpcCalls('add_drop_player')[0].body
  assert.equal(a.p_trade_group_id, REQ)
  assert.deepEqual(a.p_limits, { total: 4, active: 3, foreign_total: 2, foreign_active: 1 }, '名單上限＝守位總和；先發上限不含 NA；外籍上限照設定')
  assert.deepEqual(tableWrites(), [], '加人只經由 add_drop_player 寫入')
})

test('加人重送（提交後回應遺失）：名單已因第一次加人而滿 → 不被上限檢查擋成 400，回「已完成」且不再呼叫資料庫', async () => {
  setup({ rosterPositions: { C: 1, BN: 1 } })
  db.tables.transactions = [{ transaction_id: 't1', league_id: L, manager_id: M, player_id: ADD, transaction_type: 'ADD', trade_group_id: REQ }]
  db.tables.league_roster_positions.push({ league_id: L, manager_id: M, player_id: ADD, position: 'BN', game_date: taiwanToday() })
  const res = await addPlayer({ leagueId: L, managerId: M, playerId: ADD, position: 'BN', requestId: REQ })
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.replayed, true)
  assert.equal(body.slot, 'BN')
  assert.equal(rpcCalls().length, 0)
  assert.deepEqual(tableWrites(), [])
})

test('加人：選到 NA 格時，把 NA 格數也交給資料庫在鎖內重算（兩個請求同時搶最後一個 NA）', async () => {
  setup()
  db.tables.league_settings[0].allow_injured_to_injury_slot = 'Yes'
  db.tables.real_life_player_status = [{ player_id: ADD, status: 'MINOR' }]
  db.rpc.add_drop_player = () => ({ ok: true, slot: 'NA' })
  await addPlayer({ leagueId: L, managerId: M, playerId: ADD, position: 'NA' })
  const a = rpcCalls('add_drop_player')[0].body
  assert.equal(a.p_slot, 'NA')
  assert.equal(a.p_limits.na, 1)
  setup()
  db.rpc.add_drop_player = () => ({ ok: true, slot: 'BN' })
  await addPlayer({ leagueId: L, managerId: M, playerId: ADD, position: 'BN' })
  assert.equal('na' in rpcCalls('add_drop_player')[0].body.p_limits, false, '放 BN 時不帶 NA 上限')
})

test('加人：沒有外籍上限時，不帶外籍欄位；沒帶 request id 時伺服器自己產生', async () => {
  setup({ foreignOnTeam: null, foreignActive: null })
  db.rpc.add_drop_player = () => ({ ok: true, slot: 'BN' })
  await addPlayer({ leagueId: L, managerId: M, playerId: ADD, position: 'BN' })
  const a = rpcCalls('add_drop_player')[0].body
  assert.deepEqual(a.p_limits, { total: 4, active: 3 })
  assert.match(a.p_trade_group_id, /^[0-9a-f-]{36}$/)
})

test('加人：資料庫在鎖內發現超過上限（併發）→ 409 與清楚的訊息', async () => {
  for (const [kind, text] of [['total', /球員總數已超過上限（5\/4）/], ['active', /先發人數已超過上限（5\/4）/], ['foreign_total', /外籍球員名單人數已超過上限（5\/4）/], ['foreign_active', /外籍球員先發人數已超過上限/], ['week', /本週異動次數已達上限（4\/4）/]]) {
    setup()
    db.rpc.add_drop_player = () => ({ __error: { code: 'P0001', message: `limit_exceeded:${kind}:5/4` }, status: 400 })
    const res = await addPlayer({ leagueId: L, managerId: M, playerId: ADD, position: 'BN' })
    assert.equal(res.status, 409, kind)
    assert.match((await res.json()).error, text, kind)
  }
})

test('加人：資料庫還沒套用新版函式（找不到 p_limits 參數）→ 不帶 p_limits 重試，行為退回舊版', async () => {
  setup()
  let n = 0
  db.rpc.add_drop_player = (body) => { n++; if ('p_limits' in body) return { __error: { code: 'PGRST202', message: 'Could not find the function public.add_drop_player' }, status: 404 }; return { ok: true, slot: 'BN' } }
  const res = await addPlayer({ leagueId: L, managerId: M, playerId: ADD, position: 'BN' })
  assert.equal(res.status, 200)
  assert.equal(n, 2)
})

test('add + drop 也帶冪等鍵', async () => {
  setup()
  db.rpc.add_drop_player = () => ({ ok: true, slot: 'BN' })
  const res = await addDrop({ leagueId: L, managerId: M, addPlayerId: ADD, dropPlayerId: DROP, requestedSlot: 'BN', requestId: REQ })
  assert.equal(res.status, 200)
  assert.equal(rpcCalls('add_drop_player')[0].body.p_trade_group_id, REQ)
})

// ── 名單移動 ──
test('名單移動：把這次影響到的守位上限傳給 roster_move；超過上限 → 409', async () => {
  setup({ rosterPositions: { C: 1, '1B': 1, BN: 2, NA: 1 } })
  const day = addTaiwanDays(new Date(), 1)
  db.tables.player_list = [{ player_id: DROP, team: null, name: '舊人' }]
  db.tables.league_roster_positions = [{ league_id: L, manager_id: M, player_id: DROP, position: 'BN', game_date: day, player: { player_id: DROP, name: '舊人', identity: 'local', batter_or_pitcher: 'batter' } }]
  db.rpc.roster_move = (b) => (b.p_limits ? { __error: { code: 'P0001', message: 'limit_exceeded:position:C:2/1' }, status: 400 } : { ok: true })
  await assert.rejects(
    () => moveRoster(L, { managerId: M, playerId: DROP, currentPosition: 'BN', targetPosition: 'C', gameDate: day }),
    (e) => e.status === 409 && /剛剛被填滿/.test(e.message),
  )
  assert.deepEqual(rpcCalls('roster_move')[0].body.p_limits, { C: 1 })
})
