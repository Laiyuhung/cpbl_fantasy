import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

// 差異測試：新版 public-leagues 與舊版（循序 5 個查詢）在各種資料下回傳完全相同。
// 舊版放在 tests/_old-public-leagues.mjs（不是 *.test.mjs，不會被當成測試）；不存在就只跑新版的固定情境。
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:1'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'
let scenario = null
const calls = []
const realFetch = globalThis.fetch
globalThis.fetch = async (url) => {
  const table = new URL(String(url)).pathname.split('/').pop()
  calls.push(table)
  const t = scenario.tables[table]
  if (t === 'ERROR') return new Response(JSON.stringify({ message: 'boom' }), { status: 500, headers: { 'content-type': 'application/json' } })
  return new Response(JSON.stringify(t || []), { status: 200, headers: { 'content-type': 'application/json' } })
}
const { GET: newGet } = await import('../src/app/api/public-leagues/route.js')
const hasOld = fs.existsSync(new URL('./_old-public-leagues.mjs', import.meta.url))
const oldGet = hasOld ? (await import('./_old-public-leagues.mjs')).GET : null

const future = new Date(Date.now() + 86400000).toISOString(), past = new Date(Date.now() - 86400000).toISOString()
const L = (id, max, draft) => ({ league_id: id, league_name: id, max_teams: max, scoring_type: 's', draft_type: 'd', playoffs: 4, created_at: 'x', live_draft_time: draft })
const base = () => ({ league_settings: [L('A', 4, future), L('B', 4, null), L('C', 2, future), L('D', 4, past), L('E', 4, future), L('F', 4, future)],
  test_league: [{ league_id: 'F' }],
  league_statuses: [{ league_id: 'A', status: 'pre-draft' }, { league_id: 'B', status: 'pre-draft' }, { league_id: 'C', status: 'pre-draft' }, { league_id: 'D', status: 'pre-draft' }, { league_id: 'F', status: 'pre-draft' }],
  league_finalized_status: [{ league_id: 'B' }],
  league_members: [{ league_id: 'A', manager_id: 'm1' }, { league_id: 'A', manager_id: 'm2' }, { league_id: 'C', manager_id: 'm1' }],
  league_invites: [{ league_id: 'A', manager_id: 'm3' }, { league_id: 'A', manager_id: 'm1' }, { league_id: 'C', manager_id: 'm9' }] })

const run = async (get, tables) => { scenario = { tables }; const r = await get(); return { status: r.status, body: await r.json() } }
const scenarios = {
  '一般情境': base(),
  '沒有任何公開聯盟': { ...base(), league_settings: [] },
  '全部是測試聯盟': { ...base(), test_league: ['A', 'B', 'C', 'D', 'E', 'F'].map((league_id) => ({ league_id })) },
  '邀請占席位讓聯盟額滿': { ...base(), league_invites: [{ league_id: 'A', manager_id: 'x1' }, { league_id: 'A', manager_id: 'x2' }] },
  '邀請的人已在聯盟裡不重複占席位': { ...base(), league_invites: [{ league_id: 'A', manager_id: 'm1' }, { league_id: 'A', manager_id: 'm2' }] },
  '邀請表讀取失敗：照樣回傳': { ...base(), league_invites: 'ERROR' },
  '定案表讀取失敗：照樣回傳（不排除）': { ...base(), league_finalized_status: 'ERROR' },
  '狀態表讀取失敗 → 500': { ...base(), league_statuses: 'ERROR' },
  '成員表讀取失敗 → 500': { ...base(), league_members: 'ERROR' },
  '設定表讀取失敗 → 500': { ...base(), league_settings: 'ERROR' },
}
for (const [name, tables] of Object.entries(scenarios)) {
  test(`public-leagues：${name}`, async () => {
    const mine = await run(newGet, tables)
    if (oldGet) assert.deepEqual(mine, await run(oldGet, tables))
    else assert.ok([200, 500].includes(mine.status))
  })
}
test('固定情境的內容正確：額滿、已定案、已過開選秀時間、測試聯盟都被排除，依選秀時間排序', async () => {
  const r = await run(newGet, base())
  assert.equal(r.status, 200)
  // A：2 人 + 邀請中 m3（m1 已在聯盟不算）= 3 < 4 → 保留；B 定案；C 2 人額滿；D 已過時間；E 不是 pre-draft；F 測試聯盟
  assert.deepEqual(r.body.leagues.map((l) => [l.league_id, l.current_members]), [['A', 2]])
})
test('查詢次數：league_members 只查一次（原本兩次）', async () => {
  calls.length = 0; await run(newGet, base())
  assert.equal(calls.filter((t) => t === 'league_members').length, 1)
})
import { after } from 'node:test'
after(() => { globalThis.fetch = realFetch })
