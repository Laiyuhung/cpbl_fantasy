import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { register } from 'node:module'

register('./relative-resolver.mjs', import.meta.url) // 領域內的 './repo' 這種不帶副檔名的相對路徑

// /api/managers/[managerId]/leagues 移進 domains/membership（withApi，access: session）：權限與輸出和原本的 route 相同。
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:1'
process.env.SUPABASE_SERVICE_ROLE_KEY = 'k'

const ME = '00000000-0000-4000-8000-000000000001'
const HIM = '00000000-0000-4000-8000-000000000002'
let db
function reset() {
  db = {
    admin: [],
    managers: [{ manager_id: HIM, name: '他' }],
    league_members: [
      { league_id: 'L1', manager_id: HIM, nickname: '他的隊', role: 'member', joined_at: '2026-01-01' },
      { league_id: 'L2', manager_id: HIM, nickname: '他的另一隊', role: 'member', joined_at: '2027-01-01' },
      { league_id: 'L1', manager_id: ME, nickname: '我', role: 'member', joined_at: '2026-01-01' },
    ],
    league_invites: [], league_join_requests: [],
    league_settings: [{ league_id: 'L1', league_name: '一', scoring_type: 'H2H', max_teams: 8 }, { league_id: 'L2', league_name: '二', scoring_type: 'Roto', max_teams: 10 }],
    league_statuses: [{ league_id: 'L1', status: 'finished' }, { league_id: 'L2', status: 'pre-draft' }],
    v_league_standings: [{ league_id: 'L1', manager_id: HIM, wins: 7, losses: 3, ties: 0, rank: 2 }],
    league_final_standings: [{ league_id: 'L1', manager_id: HIM, rank: 1 }],
    league_schedule: [{ league_id: 'L1', week_start: '2026-03-01' }, { league_id: 'L2', week_start: '2027-03-01' }],
  }
}
// 很簡單的 PostgREST：只處理 eq.／in.() 篩選
const realFetch = globalThis.fetch
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url))
  const table = u.pathname.split('/').pop()
  let rows = db[table] || []
  for (const [k, v] of u.searchParams) {
    if (['select', 'order', 'limit', 'offset'].includes(k)) continue
    if (v.startsWith('eq.')) rows = rows.filter((r) => String(r[k]) === v.slice(3))
    else if (v.startsWith('in.(')) { const set = v.slice(4, -1).split(',').map((x) => x.replace(/^"|"$/g, '')); rows = rows.filter((r) => set.includes(String(r[k]))) }
  }
  const accept = new Headers(init.headers).get('accept') || ''
  const body = accept.includes('vnd.pgrst.object') ? (rows[0] ?? null) : rows
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}
after(() => { globalThis.fetch = realFetch })

const { GET } = await import('../src/app/api/managers/[managerId]/leagues/route.js')
const { _auth } = await import('../src/lib/server/handler.js')

async function call(managerId, qs = '', userId = ME) {
  const saved = _auth.getSessionUserId
  _auth.getSessionUserId = async () => userId
  try {
    const res = await GET(new Request(`http://x/api/managers/${managerId}/leagues${qs}`), { params: Promise.resolve({ managerId }) })
    return { status: res.status, body: await res.json() }
  } finally { _auth.getSessionUserId = saved }
}

test('沒登入 401、編號格式錯 400、找不到 404', async () => {
  reset()
  assert.equal((await call(HIM, '', null)).status, 401)
  assert.deepEqual((await call('abc')).body, { success: false, error: '玩家編號格式不正確' })
  assert.deepEqual((await call('00000000-0000-4000-8000-00000000ffff')).body, { success: false, error: '找不到這位玩家' })
})

test('不同聯盟的玩家不能查：403', async () => {
  reset()
  db.league_members = db.league_members.filter((m) => m.manager_id !== ME)
  const r = await call(HIM)
  assert.equal(r.status, 403)
  assert.equal(r.body.error, '只能查看和你同一個聯盟的玩家')
})

test('同聯盟：目前聯盟顯示名稱，其他遮起來；總成績與最終名次', async () => {
  reset()
  const r = await call(HIM, '?league_id=L1')
  assert.equal(r.status, 200)
  assert.equal(r.body.success, true)
  assert.deepEqual(r.body.manager, { manager_id: HIM, name: '他' })
  const [l2, l1] = r.body.leagues // 依賽季新到舊
  assert.equal(l2.masked, true); assert.equal(l2.league_name, '＊＊＊＊'); assert.equal(l2.league_id, null); assert.equal(l2.wins, null)
  assert.equal(l1.masked, false); assert.equal(l1.league_name, '一'); assert.equal(l1.team_name, '他的隊'); assert.equal(l1.final_rank, 1)
  assert.deepEqual(r.body.summary, { leagues: 2, active: 1, finished: 1, wins: 7, losses: 3, ties: 0, champion: 1, top3: 1 })
  assert.deepEqual(Object.keys(r.body), ['success', 'manager', 'leagues', 'summary', 'by_scoring'])
})

test('reveal=1 只有網站管理員有效', async () => {
  reset()
  assert.equal((await call(HIM, '?reveal=1')).body.leagues.every((l) => l.masked), true)
  db.admin = [{ manager_id: ME }]
  assert.equal((await call(HIM, '?reveal=1')).body.leagues.some((l) => l.masked), false)
})
