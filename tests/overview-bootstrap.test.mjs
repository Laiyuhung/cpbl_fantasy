import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

// 聯盟總覽 bootstrap：總覽頁已不畫舊版對戰圖，所以不再查／回傳 league_playoff_bracket 與 league_playoff_seeds（#398）。
// 同時固定其他欄位的對應（Promise.all 的解構位置錯一格，戰績／即時戰績／淘汰名單就會對調）。
const db = installFakeDb()
after(() => db.restore())
const { getOverviewBootstrap } = await import('../src/lib/server/domains/leagueRead/index.js')
const { taiwanToday } = await import('../src/lib/shared/taiwanDate.js')

const L = '00000000-0000-4000-8000-0000000000aa'
const U = '00000000-0000-4000-8000-0000000000bb'

function setup() {
  const today = taiwanToday()
  db.calls.length = 0
  db.tables = {
    league_settings: [{ league_id: L, playoffs: 'No playoffs', lock_eliminated_teams: 'Yes', roster_positions: { C: 1, BN: 1 } }],
    league_schedule: [{ id: 's5', league_id: L, week_number: 5, week_type: 'regular_season', week_start: today, week_end: today, week_label: 'W5' }],
    league_statuses: [{ league_id: L, status: 'in season' }],
    league_members: [{ league_id: L, manager_id: U, nickname: '甲', role: 'manager', joined_at: '2026-01-01T00:00:00Z', managers: { name: '甲玩家' } }],
    league_matchups: [{ id: 'm5', league_id: L, week_number: 5, manager_id_a: U, manager_id_b: null }, { id: 'm4', league_id: L, week_number: 4, manager_id_a: U, manager_id_b: null }],
    managers: [{ manager_id: U, name: '甲玩家', email_verified: true }],
    v_league_standings: [{ league_id: L, manager_id: U, rank: 1, source: 'official' }],
    v_live_league_standings: [{ league_id: L, manager_id: U, rank: 1, source: 'live' }],
    waiver_priority: [{ league_id: L, manager_id: U, rank: 3 }],
    league_playoff_eliminated: [{ league_id: L, manager_id: U, eliminated: true }],
    // 這兩張表就算有資料，也不應該被讀
    league_playoff_bracket: [{ league_id: L, round_number: 1 }],
    league_playoff_seeds: [{ league_id: L, seed: 1, manager_id: U }],
  }
}

const run = () => quiet(() => requestScope(() => getOverviewBootstrap(L, U)))

test('overview-bootstrap：不再查詢也不再回傳 brackets／playoffSeeds', async () => {
  setup()
  const out = await run()
  assert.equal(Object.hasOwn(out, 'brackets'), false)
  assert.equal(Object.hasOwn(out, 'playoffSeeds'), false)
  const touched = new Set(db.calls.map((c) => c.table))
  assert.equal(touched.has('league_playoff_bracket'), false, '不該再查 league_playoff_bracket')
  assert.equal(touched.has('league_playoff_seeds'), false, '不該再查 league_playoff_seeds')
})

test('overview-bootstrap：其他欄位各自對到正確的資料來源（沒有錯位）', async () => {
  setup()
  const out = await run()
  assert.deepEqual(out.matchups.map((m) => m.id), ['m5'], '只回目前這一週的對戰')
  assert.equal(out.currentWeek, 5)
  assert.deepEqual(out.standings.map((s) => s.source), ['official'])
  assert.deepEqual(out.liveStandings.map((s) => s.source), ['live'])
  assert.equal(out.standings[0].waiver_rank, 3)
  assert.deepEqual(out.eliminated.map((e) => e.manager_id), [U])
  assert.equal(out.lockEliminatedTeams, 'Yes')
  assert.equal(out.user.manager_id, U)
  assert.equal(out.user.name, '甲玩家')
  assert.equal(out.user.email_verified, true)
})
