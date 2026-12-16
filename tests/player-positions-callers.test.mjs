import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb, quiet } from './fake-postgrest.mjs'

// #248：守位查詢只剩 src/lib/server/playerPositions.js；這裡用假資料庫直接呼叫各個使用處，確認輸出不變。
const db = installFakeDb()
after(() => db.restore())
const { default: supabaseAdmin } = await import('../src/lib/server/supabaseAdmin.js')
const { getPositionMap, getAllPositionMap } = await import('../src/lib/server/playerPositions.js')
const { getDraftState } = await import('../src/lib/server/domains/draft/index.js')
const { loadPlayersList } = await import('../src/lib/server/loaders/playersList.js')
const { moveRoster } = await import('../src/lib/server/domains/roster/index.js')

const positions = () => ({
  v_batter_positions: [{ player_id: 1, position_list: '1B,DH' }, { player_id: 3, position_list: 'OF' }],
  v_pitcher_positions: [{ player_id: 2, position_list: 'SP' }, { player_id: 3, position_list: 'RP' }],
})

test('getAllPositionMap：整個 view 分頁讀完（超過 1000 列），二刀流以投手為準', async () => {
  db.tables = {
    v_batter_positions: Array.from({ length: 1500 }, (_, i) => ({ player_id: i + 1, position_list: 'C' })),
    v_pitcher_positions: [{ player_id: 7, position_list: 'SP' }, { player_id: 2000, position_list: 'RP' }],
  }
  db.calls.length = 0
  const map = await getAllPositionMap(supabaseAdmin)
  assert.equal(Object.keys(map).length, 1501)
  assert.equal(map[7], 'SP')
  assert.equal(map[1500], 'C')
  assert.equal(map[2000], 'RP')
  assert.equal(db.calls.filter((c) => c.table === 'v_batter_positions').length, 2) // 1000 + 500
})

test('lenient：出錯的 view 當作沒有資料（另一個照用），預設則丟出', async () => {
  db.tables = { ...positions(), v_pitcher_positions: 'ERROR' }
  await assert.rejects(getAllPositionMap(supabaseAdmin), (e) => e.message === 'boom: v_pitcher_positions')
  await assert.rejects(getPositionMap(supabaseAdmin, [1, 3]), (e) => e.message === 'boom: v_pitcher_positions')
  assert.deepEqual(await quiet(() => getAllPositionMap(supabaseAdmin, { lenient: true })), { 1: '1B,DH', 3: 'OF' })
  assert.deepEqual(await quiet(() => getPositionMap(supabaseAdmin, [1, 3], { lenient: true })), { 1: '1B,DH', 3: 'OF' })
})

// 選秀已結束（全部選完）的狀態：每一筆選秀結果補上守位
const draftTables = () => ({
  ...positions(),
  league_statuses: [{ league_id: 'L', status: 'post-draft' }],
  league_settings: [{ league_id: 'L', live_draft_time: null, live_draft_pick_time: '1 Minute', foreigner_active_limit: 3 }],
  draft_picks: [1, 2, 3, 4].map((id, i) => ({ league_id: 'L', pick_number: i + 1, round_number: 1, manager_id: 'm', player_id: id, picked_at: 'x', player: { name: `p${id}` } })),
})

test('選秀狀態：補上守位（二刀流以投手為準、查不到就不加）', async () => {
  db.tables = draftTables()
  const state = await getDraftState('L')
  assert.equal(state.status, 'completed')
  assert.deepEqual(state.picks.map((p) => p.player.position_list), ['1B,DH', 'SP', 'RP', undefined])
})

test('選秀狀態：守位查詢失敗時照舊回傳（只是沒有守位），不讓輪詢失敗', async () => {
  db.tables = { ...draftTables(), v_batter_positions: 'ERROR' }
  const state = await quiet(() => getDraftState('L'))
  assert.equal(state.status, 'completed')
  assert.deepEqual(state.picks.map((p) => p.player.position_list), [undefined, 'SP', 'RP', undefined])
})

test('球員列表（loader）：守位合併不變；守位查詢失敗時球員照常列出、守位為 null', async () => {
  const players = [1, 2, 3, 4].map((id) => ({ player_id: id, name: `p${id}`, team: 'T', available: true, add_date: '2026-01-01' }))
  db.tables = { ...positions(), player_list: players }
  const list = await loadPlayersList({ availableOnly: true, hideTest: true, date: '2026-01-01' })
  assert.deepEqual(list.map((p) => p.position_list), ['1B,DH', 'SP', 'RP', null])

  db.tables = { ...positions(), v_batter_positions: 'ERROR', player_list: players }
  const degraded = await quiet(() => loadPlayersList({ availableOnly: true, hideTest: true, date: '2026-01-02' })) // 換日期避開 15 秒快取
  assert.deepEqual(degraded.map((p) => p.position_list), [null, 'SP', 'RP', null])
})

// 名單移動：被換下來的球員能不能去主球員原本的守位，看的是共用的守位（二刀流以投手為準）
const moveTables = (extra = {}) => ({
  league_roster_positions: [
    { league_id: 'L', manager_id: 'm', game_date: '2099-04-01', player_id: 10, position: '1B', player: { batter_or_pitcher: 'batter' } },
    { league_id: 'L', manager_id: 'm', game_date: '2099-04-01', player_id: 20, position: '2B', player: { batter_or_pitcher: 'batter' } },
  ],
  player_list: [{ player_id: 10, team: 'T' }, { player_id: 20, team: 'T' }],
  league_settings: [{ league_id: 'L', roster_positions: { '1B': 1, '2B': 1, BN: 5 } }],
  real_life_player_status: [{ player_id: 20, status: 'MAJOR' }],
  v_batter_positions: [{ player_id: 20, position_list: '2B, 1B' }],
  v_pitcher_positions: [],
  ...extra,
})
const move = () => moveRoster('L', { managerId: 'm', playerId: 10, targetPosition: '2B', currentPosition: '1B', gameDate: '2099-04-01' })

test('名單移動：被換下的球員能守主球員的位置就交換', async () => {
  db.tables = moveTables()
  db.rpc = { roster_move: () => ({ ok: true }) }
  const { updates } = await move()
  assert.deepEqual(updates, [{ player_id: 10, new_position: '2B' }, { player_id: 20, new_position: '1B' }])
})

test('名單移動：二刀流以投手守位為準（和原本相同），不能守 1B 就退到 BN', async () => {
  db.tables = moveTables({ v_pitcher_positions: [{ player_id: 20, position_list: 'RP' }] })
  db.rpc = { roster_move: () => ({ ok: true }) }
  const { updates } = await move()
  assert.deepEqual(updates, [{ player_id: 10, new_position: '2B' }, { player_id: 20, new_position: 'BN' }])
})

test('名單移動：守位查詢失敗就丟出，不在不知道守位的情況下寫入', async () => {
  db.tables = moveTables({ v_batter_positions: 'ERROR' })
  let called = false
  db.rpc = { roster_move: () => { called = true; return { ok: true } } }
  await assert.rejects(move(), (e) => e.message === 'boom: v_batter_positions')
  assert.equal(called, false)
})
