import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, quiet, requestScope } from './fake-postgrest.mjs'

// #458：「鎖定已淘汰隊伍」為是時，提出交易也要擋（發起人或對象任何一方已淘汰），和回應交易一致；為否時不擋。
// 換先發／板凳（moveRoster）維持不擋，這裡不處理。
const db = installFakeDb()
after(() => db.restore())
const { proposeTrade } = await import('../src/lib/server/domains/trade/index.js')

const L = '00000000-0000-4000-8000-0000000000aa'
const A = '00000000-0000-4000-8000-00000000000a' // 發起人
const B = '00000000-0000-4000-8000-00000000000b' // 對象
const PA = '00000000-0000-4000-8000-000000000001'
const PB = '00000000-0000-4000-8000-000000000002'

function setup({ lock = true, eliminated = [] } = {}) {
  db.calls.length = 0
  db.tables = {
    league_members: [{ league_id: L, manager_id: A }, { league_id: L, manager_id: B }],
    league_player_ownership: [{ league_id: L, player_id: PA, manager_id: A }, { league_id: L, player_id: PB, manager_id: B }],
    league_settings: [{ league_id: L, trade_end_date: null, lock_eliminated_teams: lock ? 'Yes' : 'No' }],
    league_playoff_eliminated: eliminated.map((m) => ({ league_id: L, manager_id: m, eliminated: true })),
    pending_trade: [],
  }
}
const propose = () => quiet(() => requestScope(() => proposeTrade(A, { leagueId: L, recipientId: B, initiatorPlayerIds: [PA], recipientPlayerIds: [PB] })))
const inserted = () => db.calls.some((c) => c.table === 'pending_trade' && c.method === 'POST')

test('鎖定開、發起人已淘汰 → 403「交易發起人的隊伍已被淘汰」，沒有寫入', async () => {
  setup({ eliminated: [A] })
  await assert.rejects(propose, (e) => e.status === 403 && /交易發起人的隊伍已被淘汰/.test(e.message))
  assert.equal(inserted(), false)
})

test('鎖定開、對象已淘汰 → 403「交易對象的隊伍已被淘汰」，沒有寫入', async () => {
  setup({ eliminated: [B] })
  await assert.rejects(propose, (e) => e.status === 403 && /交易對象的隊伍已被淘汰/.test(e.message))
  assert.equal(inserted(), false)
})

test('鎖定開、雙方都沒淘汰 → 可以提出交易', async () => {
  setup({ eliminated: [] })
  await propose()
  assert.equal(inserted(), true)
})

test('鎖定關（No）、雙方都已淘汰 → 仍可提出交易', async () => {
  setup({ lock: false, eliminated: [A, B] })
  await propose()
  assert.equal(inserted(), true)
})

test('提出交易檢查淘汰，換陣容（moveRoster）不檢查', () => {
  const trade = readFileSync(new URL('../src/lib/server/domains/trade/service.js', import.meta.url), 'utf8')
  const propose = trade.slice(trade.indexOf('export async function proposeTrade'), trade.indexOf('export async function respondToTrade'))
  assert.match(propose, /checkEliminatedStatus\(leagueId, userId\)/)
  assert.match(propose, /checkEliminatedStatus\(leagueId, recipientId\)/)
  const roster = readFileSync(new URL('../src/lib/server/domains/roster/service.js', import.meta.url), 'utf8')
  const move = roster.slice(roster.indexOf('export async function moveRoster'), roster.indexOf('export async function dropPlayer'))
  assert.doesNotMatch(move, /checkEliminatedStatus/)
})
