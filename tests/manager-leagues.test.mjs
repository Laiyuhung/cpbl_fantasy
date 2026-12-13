import test, { after } from 'node:test'
import assert from 'node:assert/strict'

// getManagerLeagues：查詢數固定（不隨聯盟數成長），且「Bye、對手暱稱為空、查無排名、已結束賽季」等情況的輸出正確。
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:1'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
const ME = 'me', OPP = 'opp'
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10)
const addDays = (d, n) => new Date(Date.parse(d) + n * 86400e3).toISOString().slice(0, 10)
const week = (league_id, n, s, e) => ({ league_id, week_number: n, week_start: s, week_end: e })
const mem = (league_id, status, name) => ({ league_id, nickname: `me-${league_id}`, role: 'member', league_settings: { league_id, league_name: name, live_draft_time: null, league_statuses: { status } } })
const tables = {
  league_members_mine: [mem('L1', 'in season', '聯盟一'), mem('L2', 'finished', '聯盟二'), mem('L3', 'pre-draft', '聯盟三'), mem('L4', 'playoffs', '聯盟四')],
  v_league_standings: [
    { league_id: 'L1', manager_id: ME, rank: 1, wins: 5, losses: 2, ties: 0, win_pct: 0.71 }, { league_id: 'L1', manager_id: OPP, rank: 2, wins: 4, losses: 3, ties: 0, win_pct: 0.57 },
    { league_id: 'L2', manager_id: ME, rank: 3, wins: 1, losses: 9, ties: 0, win_pct: 0.1 },
    // L4：我沒有排名列；對手有兩列（.single() 會失敗 → 視為沒有）
    { league_id: 'L4', manager_id: OPP, rank: 1, wins: 1, losses: 0, ties: 0, win_pct: 1 }, { league_id: 'L4', manager_id: OPP, rank: 9, wins: 0, losses: 0, ties: 0, win_pct: 0 },
  ],
  league_schedule: [week('L1', 1, addDays(today, -3), addDays(today, 3)), week('L2', 1, '2026-04-01', '2026-04-07'), week('L2', 2, '2026-04-08', '2026-04-14'), week('L4', 1, addDays(today, -10), addDays(today, -4)), week('L4', 2, addDays(today, -3), addDays(today, 3))],
  league_matchups: [
    { league_id: 'L1', score_a: 7, score_b: 5, manager_id_a: ME, manager_id_b: OPP, week_number: 1 },
    { league_id: 'L2', score_a: 3, score_b: 8, manager_id_a: OPP, manager_id_b: ME, week_number: 2 },
    { league_id: 'L4', score_a: 1, score_b: 2, manager_id_a: ME, manager_id_b: null, week_number: 2 }, // Bye
  ],
  league_members_all: [{ league_id: 'L1', manager_id: OPP, nickname: '對手甲' }, { league_id: 'L2', manager_id: OPP, nickname: null }],
}
const log = []
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
  const u = new URL(String(url)); const table = u.pathname.split('/').pop(); log.push(table)
  let data = []
  if (table === 'league_members') data = u.searchParams.get('select')?.includes('league_settings') ? tables.league_members_mine : tables.league_members_all
  else if (tables[table]) data = tables[table]
  else if (table === 'league_settings') data = []
  return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } })
}
after(() => { globalThis.fetch = realFetch })
const { default: db } = await import('../src/lib/server/supabaseAdmin.js')
const { getManagerLeagues } = await import('../src/lib/server/getManagerLeagues.js')

test('輸出內容：排名、對戰、Bye、查無資料、已結束賽季年度', async () => {
  const out = await getManagerLeagues(db, ME)
  const by = Object.fromEntries(out.map((l) => [l.league_id, l]))
  assert.deepEqual(by.L1.stats, { rank: 1, wins: 5, losses: 2, ties: 0, win_pct: 0.71 })
  assert.deepEqual(by.L1.matchup, { myScore: 7, opponentScore: 5, opponentName: '對手甲', opponentStats: { rank: 2, wins: 4, losses: 3, ties: 0 }, week: 1, isPastWeek: false })
  assert.equal(by.L2.matchup.opponentName, null); assert.equal(by.L2.matchup.myScore, 8); assert.equal(by.L2.matchup.isPastWeek, true)
  assert.equal(by.L2.season_year, 2026)
  assert.equal(by.L3.stats, null); assert.equal(by.L3.matchup, null) // 還沒選秀：不查數據
  assert.equal(by.L4.stats, null) // 沒有排名列
  assert.equal(by.L4.matchup.opponentName, 'Bye'); assert.equal(by.L4.matchup.opponentStats, null)
})
test('查詢數固定：4 個聯盟只打 4 個批次查詢（不是每個聯盟 5 個）', async () => {
  log.length = 0
  await getManagerLeagues(db, ME)
  const perTable = log.reduce((m, t) => ((m[t] = (m[t] || 0) + 1), m), {})
  assert.equal(perTable.v_league_standings, 1); assert.equal(perTable.league_schedule, 2) // 批次一次 + finished 年份一次
  assert.equal(perTable.league_matchups, 1); assert.equal(perTable.league_members, 2) // 我的聯盟一次 + 對手暱稱批次一次
})
test('light 模式（側欄用）：名單、狀態、年度不變，但不查戰績／對戰，stats 與 matchup 為 null', async () => {
  const full = await getManagerLeagues(db, ME)
  log.length = 0
  const light = await getManagerLeagues(db, ME, { light: true })
  const strip = (l) => ({ ...l, stats: null, matchup: null })
  assert.deepEqual(light, full.map(strip))
  assert.ok(!log.includes('v_league_standings')); assert.ok(!log.includes('league_matchups'))
  assert.equal(log.filter((t) => t === 'league_members').length, 1) // 只剩「我的聯盟」一次
})
