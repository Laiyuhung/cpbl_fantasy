import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

// 聯盟內積分排行的 API（#484 PR 6）：GET /api/league/[leagueId]/ratings。只用 ZZ 假資料。
const db = installFakeDb()
after(() => db.restore())
const { getLeagueRatings } = await import('../src/lib/server/domains/rating/index.js')
const { clearTestLeagueCache, getTestLeagueIds } = await import('../src/lib/server/testLeagues.js')

const L = '00000000-0000-4000-8000-0000000000aa'
const L2 = '00000000-0000-4000-8000-0000000000bb'
const M1 = '00000000-0000-4000-8000-000000000001'
const M2 = '00000000-0000-4000-8000-000000000002'
const M3 = '00000000-0000-4000-8000-000000000003'
const OUTSIDER = '00000000-0000-4000-8000-000000000009'

const members = [
  { league_id: L, manager_id: M1, nickname: 'ZZ一號', email_address: 'zz1@example.test', managers: { name: 'ZZ帳號一' } },
  { league_id: L, manager_id: M2, nickname: 'ZZ二號' },
  { league_id: L, manager_id: M3, nickname: 'ZZ三號' }, // 沒有 manager_ratings 列（新帳號）
  { league_id: L2, manager_id: OUTSIDER, nickname: 'ZZ外人' }, // 別的聯盟
]
const ratings = [
  { manager_id: M1, rating: 534.5, games: 12, last_batch_date: '2027-04-11' },
  { manager_id: M2, rating: 480.25, games: 4, last_batch_date: '2027-04-11' },
  { manager_id: OUTSIDER, rating: 900, games: 40, last_batch_date: '2027-04-11' },
]
const history = [
  { id: 1, manager_id: M1, batch_date: '2027-04-04', delta: 9, anchor_pull: 0 },
  { id: 2, manager_id: M1, batch_date: '2027-04-11', delta: 6.5, anchor_pull: 1 },
  { id: 3, manager_id: M2, batch_date: '2027-04-11', delta: -6.5, anchor_pull: -0.5 },
]

beforeEach(() => {
  clearTestLeagueCache()
  db.calls.length = 0
  db.tables = { league_members: members, manager_ratings: ratings, manager_rating_history: history, test_league: [] }
})

const call = (id = L) => quiet(() => requestScope(() => getLeagueRatings(id)))

test('有資料：成員依戰績分排名、等級、最近變動；沒有 manager_ratings 列的成員補預設（500／0 場／白銀），不再有定位中', async () => {
  const out = await call()
  assert.equal(out.success, true)
  assert.equal(out.hasData, true)
  assert.equal(out.isTestLeague, false)
  assert.deepEqual(out.players.map((p) => [p.manager_id, p.nickname, p.rating, p.games, p.tier, p.rank, p.delta_last]), [
    [M1, 'ZZ一號', 534.5, 12, 'silver', 1, 7.5], // 最近結算日 4/11：6.5 + 1，不含 4/04 的 9
    [M3, 'ZZ三號', 500, 0, 'silver', 2, null],
    [M2, 'ZZ二號', 480.25, 4, 'silver', 3, -7], // 只有 4 場也直接有等級
  ])
})

test('不外洩個資：只回暱稱、分數、場數、等級、名次、變動；沒有 email 與帳號名稱；不含其他聯盟的人', async () => {
  const out = await call()
  const text = JSON.stringify(out)
  assert.doesNotMatch(text, /email|zz1@example|ZZ帳號|managers/)
  assert.doesNotMatch(text, new RegExp(OUTSIDER))
  for (const p of out.players) assert.deepEqual(Object.keys(p).sort(), ['delta_last', 'games', 'manager_id', 'nickname', 'rank', 'rating', 'tier'])
})

test('全員 0 場：hasData: true（沒有定位期），成員列出（500／白銀），不讀歷史表', async () => {
  db.tables.manager_ratings = []
  const out = await call()
  assert.equal(out.hasData, true)
  assert.equal(out.players.length, 3)
  assert.ok(out.players.every((p) => p.rating === 500 && p.games === 0 && p.tier === 'silver' && p.rank === 1))
  assert.equal(db.calls.some((c) => c.table === 'manager_rating_history'), false)
})

test('測試聯盟：照樣列出每位成員的目前積分（0 場也顯示），isTestLeague: true 讓前端加說明', async () => {
  db.tables.test_league = [{ league_id: L }]
  db.tables.manager_ratings = []
  const out = await call()
  assert.equal(out.isTestLeague, true)
  assert.equal(out.hasData, true)
  assert.equal(out.players.length, 3)
  assert.ok(out.players.every((p) => p.rating === 500 && p.games === 0 && p.tier === 'silver'))
})

test('測試聯盟：成員已有積分紀錄時顯示真實帳號積分，不含其他聯盟的人', async () => {
  db.tables.test_league = [{ league_id: L }]
  const out = await call()
  assert.equal(out.isTestLeague, true)
  assert.doesNotMatch(JSON.stringify(out), new RegExp(OUTSIDER))
})

test('聯盟沒有成員：回空榜單', async () => {
  const out = await call('00000000-0000-4000-8000-0000000000cc')
  assert.deepEqual(out, { success: true, hasData: false, isTestLeague: false, players: [] })
})

test('只選需要的欄位：成員只讀 manager_id 與 nickname（不讀 email 與帳號名稱）、積分與歷史只讀排行要用的欄位', async () => {
  await call()
  const selectOf = (table) => new Map(db.calls.find((c) => c.table === table).params).get('select').replace(/\s+/g, '')
  assert.equal(selectOf('league_members'), 'manager_id,nickname')
  assert.equal(selectOf('manager_ratings'), 'manager_id,rating,games,last_batch_date')
  assert.equal(selectOf('manager_rating_history'), 'manager_id,batch_date,delta,anchor_pull')
})

test('讀取量：一個聯盟只查 league_members、manager_ratings 各一次、歷史表最多一次，不是每位玩家各查一次；不讀 system_settings（開關只管結算）', async () => {
  await call()
  const count = (t) => db.calls.filter((c) => c.table === t).length
  assert.equal(count('league_members'), 1)
  assert.equal(count('manager_ratings'), 1)
  assert.equal(count('manager_rating_history'), 1)
  assert.equal(count('system_settings'), 0)
  assert.ok(db.calls.every((c) => c.method === 'GET'), '只讀不寫')
  // 歷史只查這個聯盟的成員，不查別的聯盟的人
  const hist = db.calls.find((c) => c.table === 'manager_rating_history')
  assert.doesNotMatch(JSON.stringify(hist.params), new RegExp(OUTSIDER))
})

// 審查必修 1：test_league 讀取失敗時不能當成「不是測試聯盟」。
test('測試聯盟清單讀取失敗：回 500，而且完全不讀成員與積分（不會把測試聯盟的積分回傳出去）', async () => {
  db.tables = { league_members: members, manager_ratings: ratings, manager_rating_history: history, test_league: 'ERROR' }
  await assert.rejects(call(), (e) => e.status === 500)
  const readTables = db.calls.map((c) => c.table)
  assert.deepEqual(readTables.filter((t) => t !== 'test_league'), [], '不能再讀任何成員或積分資料')
})

test('既有呼叫端的預設行為不變：getTestLeagueIds() 讀取失敗仍回空集合，只有 { strict: true } 才丟錯', async () => {
  db.tables = { test_league: 'ERROR' }
  clearTestLeagueCache()
  assert.equal((await quiet(() => requestScope(() => getTestLeagueIds()))).size, 0)
  clearTestLeagueCache()
  await assert.rejects(quiet(() => requestScope(() => getTestLeagueIds({ strict: true }))))
  // 正常讀取時兩種模式結果一樣
  db.tables = { test_league: [{ league_id: L2 }] }
  clearTestLeagueCache()
  assert.deepEqual([...(await getTestLeagueIds({ strict: true }))], [L2])
  assert.deepEqual([...(await getTestLeagueIds())], [L2])
})

test('資料庫失敗：丟 500（讀成員、讀積分、讀歷史各一個）', async () => {
  for (const table of ['league_members', 'manager_ratings', 'manager_rating_history']) {
    clearTestLeagueCache()
    db.tables = { league_members: members, manager_ratings: ratings, manager_rating_history: history, test_league: [], [table]: 'ERROR' }
    await assert.rejects(call(), (e) => e.status === 500, `${table} 失敗應丟 500`)
  }
})

test('歷史表的最近變動：成員之間最近結算日不同也各自取自己的那一天', async () => {
  db.tables.manager_ratings = [
    { manager_id: M1, rating: 534.5, games: 12, last_batch_date: '2027-04-11' },
    { manager_id: M2, rating: 480.25, games: 4, last_batch_date: '2027-04-04' },
  ]
  db.tables.manager_rating_history = [
    { id: 1, manager_id: M1, batch_date: '2027-04-11', delta: 6, anchor_pull: 0 },
    { id: 2, manager_id: M2, batch_date: '2027-04-04', delta: -3, anchor_pull: 0 },
    { id: 3, manager_id: M2, batch_date: '2027-03-28', delta: 100, anchor_pull: 0 },
  ]
  const out = await call()
  const byId = Object.fromEntries(out.players.map((p) => [p.manager_id, p.delta_last]))
  assert.equal(byId[M1], 6)
  assert.equal(byId[M2], -3)
})

test('route：與 /api/league/[id] 相同的讀取權限、private 短快取、只呼叫 getLeagueRatings，不看積分開關', () => {
  const src = readFileSync(new URL('../src/app/api/league/[leagueId]/ratings/route.js', import.meta.url), 'utf8')
  assert.match(src, /requireLeagueReadable\(leagueId,\s*\{\s*allowInvited:\s*true\s*\}\)/)
  assert.match(src, /'Cache-Control':\s*'private, max-age=60'/)
  assert.match(src, /getLeagueRatings\(leagueId\)/)
  assert.match(src, /from '@\/lib\/server\/domains\/rating'/)
  const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n') // 註解裡會提到開關，只檢查程式碼
  assert.doesNotMatch(code, /rating_enabled|readFlag|system_settings/)
})

test('前端：RatingPanel 打 /ratings、沒有權限時整個區塊不顯示、空狀態用 hasData', () => {
  const api = readFileSync(new URL('../src/lib/client/api/rating.js', import.meta.url), 'utf8')
  assert.match(api, /\/api\/league\/\$\{leagueId\}\/ratings/)
  const panel = readFileSync(new URL('../src/components/overview/RatingPanel.js', import.meta.url), 'utf8')
  assert.match(panel, /getLeagueRatings\(leagueId/)
  assert.match(panel, /!data\?\.hasData/)
  assert.match(panel, /賽季開始後，每週對戰結算完成，這裡會顯示積分與等級。/)
  const page = readFileSync(new URL('../src/app/league/[leagueId]/page.js', import.meta.url), 'utf8')
  assert.equal((page.match(/<RatingPanel leagueId=\{leagueId\} myManagerId=\{myManagerId\} \/>/g) || []).length, 2, '賽季中與選秀前兩種畫面都要有')
})
