import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { installFakeDb, requestScope, quiet } from './fake-postgrest.mjs'

// 全站積分排行的 API 領域函式（#484 PR 7）：getLeaderboard／getRatingPrivacy／setRatingPrivacy。只用 ZZ 假資料。
const db = installFakeDb()
after(() => db.restore())
const { getLeaderboard, getRatingPrivacy, setRatingPrivacy, createLeaderboardService } = await import('../src/lib/server/domains/rating/index.js')

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const [A, B, C, D, E, F, G, H, I, J] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(id)
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')

const ratings = () => [
  { manager_id: A, rating: 700.5, games: 20, last_batch_date: '2027-04-11' }, // platinum
  { manager_id: B, rating: 612.3, games: 14, last_batch_date: '2027-04-11' }, // gold（選擇隱藏）
  { manager_id: C, rating: 612.25, games: 12, last_batch_date: '2027-04-11' }, // gold
  { manager_id: D, rating: 480, games: 10, last_batch_date: '2027-04-04' }, // silver，剛好 10 場，與 I 同分
  { manager_id: I, rating: 480, games: 15, last_batch_date: '2027-04-11' }, // silver，與 D 同分（場數多的排前面）
  { manager_id: E, rating: 530, games: 9, last_batch_date: '2027-04-11' }, // 只有 9 場也上榜（沒有定位期；門檻是完成 1 場）
  { manager_id: F, rating: 505, games: 30, last_batch_date: '2027-04-11' }, // silver
  { manager_id: G, rating: 400, games: 11, last_batch_date: '2027-04-11' }, // bronze
  { manager_id: J, rating: 500, games: 0, last_batch_date: null }, // 0 場：有列但還沒有結算，不上榜
]
const managers = () => [
  { manager_id: A, name: 'ZZ甲', email_address: 'zz-a@example.test', password: 'secret-hash-a', hide_from_leaderboard: false },
  { manager_id: B, name: 'ZZ乙', email_address: 'zz-b@example.test', password: 'secret-hash-b', hide_from_leaderboard: true },
  { manager_id: C, name: 'ZZ丙', email_address: 'zz-c@example.test', password: 'x', hide_from_leaderboard: false },
  { manager_id: D, name: 'ZZ丁', email_address: 'zz-d@example.test', password: 'x', hide_from_leaderboard: false },
  { manager_id: E, name: 'ZZ戊', email_address: 'zz-e@example.test', password: 'x', hide_from_leaderboard: false },
  { manager_id: F, name: 'ZZ己', email_address: 'zz-f@example.test', password: 'x', hide_from_leaderboard: false },
  { manager_id: G, name: 'ZZ庚', email_address: 'zz-g@example.test', password: 'x', hide_from_leaderboard: false },
  { manager_id: H, name: 'ZZ辛', email_address: 'zz-h@example.test', password: 'x', hide_from_leaderboard: false }, // 沒有任何積分列（新帳號）
  { manager_id: I, name: 'ZZ壬', email_address: 'zz-i@example.test', password: 'x', hide_from_leaderboard: false },
  { manager_id: J, name: 'ZZ癸', email_address: 'zz-j@example.test', password: 'x', hide_from_leaderboard: false }, // 有積分列但 0 場
]
const history = () => [
  { id: 1, manager_id: A, batch_date: '2027-04-04', delta: 9, anchor_pull: 0 },
  { id: 2, manager_id: A, batch_date: '2027-04-11', delta: 6.5, anchor_pull: 1 },
  { id: 3, manager_id: C, batch_date: '2027-04-11', delta: -3, anchor_pull: 0.25 },
  { id: 4, manager_id: D, batch_date: '2027-04-04', delta: 2, anchor_pull: 0 },
  { id: 5, manager_id: E, batch_date: '2027-04-11', delta: 1, anchor_pull: 0 },
]

beforeEach(() => {
  db.calls.length = 0
  db.writeRows = {}
  db.tables = { manager_ratings: ratings(), managers: managers(), manager_rating_history: history() }
})

const call = (me, query = {}) => quiet(() => requestScope(() => getLeaderboard(me, query)))
const selectOf = (table, nth = 0) => new Map(db.calls.filter((c) => c.table === table)[nth].params).get('select').replace(/\s+/g, '')

test('榜單：完成 1 場以上就上榜（沒有定位期，0 場不上榜）；同分並列（場數多的在前）；隱藏者不在列表、但名次與人數照算（名次跳號）', async () => {
  const out = await call(A)
  // 上榜 8 人：A 700.5、B 612.3（隱藏）、C 612.25、E 530、F 505、I 480、D 480、G 400；J 0 場、H 沒有列：不上榜
  assert.equal(out.total, 8)
  assert.equal(out.listTotal, 7)
  assert.deepEqual(out.players.map((p) => [p.name, p.rank, p.rating, p.games, p.tier]), [
    ['ZZ甲', 1, 700.5, 20, 'platinum'],
    ['ZZ丙', 3, 612.25, 12, 'gold'], // B（隱藏）占掉第 2 名
    ['ZZ戊', 4, 530, 9, 'silver'], // 只有 9 場，一樣上榜、一樣有等級
    ['ZZ己', 5, 505, 30, 'silver'],
    ['ZZ壬', 6, 480, 15, 'silver'], // D 與 I 同分：並列第 6，場數多的 I 在前
    ['ZZ丁', 6, 480, 10, 'silver'],
    ['ZZ庚', 8, 400, 11, 'bronze'], // 並列之後跳號
  ])
  assert.deepEqual(out.players.map((p) => p.isMe), [true, false, false, false, false, false, false])
  assert.equal(out.players.some((p) => p.name === 'ZZ癸'), false, '0 場不上榜')
})

test('最近變動：只加總該玩家最近一個結算日（變動＋錨點拉回），沒有結算過的人是 null', async () => {
  const out = await call(A)
  const by = Object.fromEntries(out.players.map((p) => [p.name, p.delta_last]))
  assert.equal(by['ZZ甲'], 7.5) // 4/11：6.5 + 1，不含 4/04 的 9
  assert.equal(by['ZZ丙'], -2.75)
  assert.equal(by['ZZ丁'], 2) // 最近結算日是 4/04
  assert.equal(by['ZZ己'], null)
  assert.equal(out.me.delta_last, 7.5)
})

test('我的名次：已上榜有名次與前 N%；隱藏的人看得到自己的名次與前 N%，但不在列表', async () => {
  const hiddenMe = await call(B)
  assert.equal(hiddenMe.me.provisional, false)
  assert.equal(hiddenMe.me.rank, 2)
  assert.equal(hiddenMe.me.percentile, 25) // 2 ÷ 8 = 25%
  assert.equal(hiddenMe.me.hidden, true)
  assert.equal(hiddenMe.players.some((p) => p.name === 'ZZ乙'), false)
  assert.equal(hiddenMe.players.some((p) => p.isMe), false)
  const top = await call(A)
  assert.deepEqual([top.me.rank, top.me.percentile, top.me.hidden, top.me.tier], [1, 13, false, 'platinum']) // 1 ÷ 8 = 12.5% → 進位 13
})

test('我的名次：9 場也上榜有名次；0 場（有列或沒有列的新帳號）是 500 分／白銀、尚未上榜、沒有名次', async () => {
  const nine = await call(E)
  assert.deepEqual([nine.me.provisional, nine.me.rating, nine.me.games, nine.me.tier, nine.me.rank, nine.me.percentile], [false, 530, 9, 'silver', 4, 50])
  assert.equal(nine.me.delta_last, 1)
  // provisional 旗標的語意是「尚未上榜」；等級仍是真實等級（0 場的 500 分是白銀）
  const zeroRow = await call(J)
  assert.deepEqual([zeroRow.me.provisional, zeroRow.me.rating, zeroRow.me.games, zeroRow.me.tier, 'rank' in zeroRow.me], [true, 500, 0, 'silver', false])
  assert.equal(zeroRow.total, 8) // 自己不算在上榜人數裡
  const fresh = await call(H)
  assert.deepEqual([fresh.me.provisional, fresh.me.rating, fresh.me.games, fresh.me.tier, fresh.me.delta_last], [true, 500, 0, 'silver', null])
})

test('等級篩選保留全站名次；分頁邊界', async () => {
  const silver = await call(A, { tier: 'silver' })
  assert.deepEqual(silver.players.map((p) => [p.name, p.rank]), [['ZZ戊', 4], ['ZZ己', 5], ['ZZ壬', 6], ['ZZ丁', 6]])
  assert.equal(silver.listTotal, 4)
  assert.equal(silver.tier, 'silver')
  const none = await call(A, { tier: 'diamond' })
  assert.deepEqual([none.players.length, none.listTotal, none.hasData], [0, 0, true])
  const p1 = await call(A, { pageSize: '2' })
  const p3 = await call(A, { pageSize: '2', page: '3' })
  const p4 = await call(A, { pageSize: '2', page: '4' })
  const p5 = await call(A, { pageSize: '2', page: '5' })
  assert.deepEqual([p1.players.length, p1.pages, p1.hasMore], [2, 4, true]) // 可見 7 人（隱藏的 B 不算）
  assert.deepEqual([p3.players.length, p3.hasMore, p3.page], [2, true, 3])
  assert.deepEqual([p4.players.length, p4.hasMore], [1, false])
  assert.deepEqual([p5.players.length, p5.hasMore], [0, false])
})

test('不合法的查詢參數回 400', async () => {
  for (const q of [{ page: '0' }, { pageSize: '101' }, { tier: 'provisional' }, { tier: 'zzz' }, { page: 'x' }]) {
    await assert.rejects(call(A, q), (e) => e.status === 400, JSON.stringify(q))
  }
})

test('空榜：沒有人完成 1 場 → hasData: false、players 空，自己尚未上榜但有積分與等級；total 為 0', async () => {
  db.tables.manager_ratings = [{ manager_id: A, rating: 520, games: 0, last_batch_date: null }]
  const out = await call(A)
  assert.deepEqual([out.hasData, out.total, out.listTotal, out.players.length, out.pages], [false, 0, 0, 0, 1])
  assert.deepEqual([out.me.provisional, out.me.rating, out.me.games, out.me.tier], [true, 520, 0, 'silver'])
  db.tables.manager_ratings = []
  const empty = await call(A)
  assert.deepEqual([empty.hasData, empty.me.rating, empty.me.games], [false, 500, 0])
})

test('不外洩個資：玩家只有 rank、name、rating、games、tier、delta_last、isMe；回傳沒有 manager_id、email、密碼', async () => {
  const out = await call(A)
  for (const p of out.players) assert.deepEqual(Object.keys(p).sort(), ['delta_last', 'games', 'isMe', 'name', 'rank', 'rating', 'tier'])
  const text = JSON.stringify(out)
  assert.doesNotMatch(text, /email|zz-a@|secret-hash|password|manager_id|hide_from_leaderboard/)
  for (const n of [A, B, C, D, E, F, G, H, I]) assert.equal(text.includes(n), false, '不回傳任何玩家的內部編號')
  assert.deepEqual(Object.keys(out).sort(), ['hasData', 'hasMore', 'listTotal', 'me', 'page', 'pageSize', 'pages', 'players', 'privacy', 'success', 'tier', 'total'])
  assert.ok(!('last_batch_date' in out.me), '內部欄位不外露')
})

test('只選需要的欄位：managers 只讀 manager_id、name（與隱藏旗標查詢只讀 manager_id），積分與歷史只讀排行要用的欄位', async () => {
  await call(A)
  const managersSelects = db.calls.filter((c) => c.table === 'managers').map((c) => new Map(c.params).get('select').replace(/\s+/g, ''))
  assert.deepEqual(managersSelects.sort(), ['manager_id', 'manager_id,name'].sort())
  assert.equal(selectOf('manager_ratings'), 'manager_id,rating,games,last_batch_date')
  assert.equal(selectOf('manager_rating_history'), 'manager_id,batch_date,delta,anchor_pull')
  assert.doesNotMatch(JSON.stringify(db.calls.map((c) => c.params)), /email|password|token/)
})

test('讀取量固定：與玩家人數無關（manager_ratings 1 次、managers 2 次、歷史 1 次）；尚未上榜的我多讀自己 1 列；只讀不寫；名稱只查這一頁', async () => {
  await call(A, { pageSize: '2' })
  const count = (t) => db.calls.filter((c) => c.table === t).length
  assert.deepEqual([count('manager_ratings'), count('managers'), count('manager_rating_history')], [1, 2, 1])
  assert.ok(db.calls.every((c) => c.method === 'GET'))
  const namesCall = db.calls.filter((c) => c.table === 'managers').find((c) => new Map(c.params).get('select').includes('name'))
  const inList = new Map(namesCall.params).get('manager_id') // in.(id1,id2)
  assert.equal(inList.split(',').length, 2, '只查這一頁的 2 位玩家')
  db.calls.length = 0
  await call(H) // 尚未上榜（沒有結算過）：多讀自己的 manager_ratings 一列
  assert.equal(db.calls.filter((c) => c.table === 'manager_ratings').length, 2)
})

test('資料庫失敗：丟 500（積分、隱藏清單、名稱、歷史各一個）', async () => {
  for (const table of ['manager_ratings', 'managers', 'manager_rating_history']) {
    db.tables = { manager_ratings: ratings(), managers: managers(), manager_rating_history: history(), [table]: 'ERROR' }
    await assert.rejects(call(A), (e) => e.status === 500, `${table} 失敗應丟 500`)
  }
})

// ── 欄位還沒建（20270175 尚未套用）：用注入的 repo 模擬 PostgREST 的錯誤 ───────────────────────────
const MISSING = { code: '42703', message: 'column managers.hide_from_leaderboard does not exist' }
function fakeRepo(over = {}) {
  return {
    listEligibleRatings: async () => ({ data: ratings(), error: null }),
    listHiddenManagerIds: async () => ({ data: [], error: null }),
    findRatingFor: async () => ({ data: null, error: null }),
    listManagerNames: async (ids) => ({ data: ids.map((i) => ({ manager_id: i, name: `ZZ${i.slice(-2)}` })), error: null }),
    listHistoryDeltasFor: async () => ({ data: [], error: null }),
    findHideFlag: async () => ({ data: { hide_from_leaderboard: false }, error: null }),
    updateHideFlag: async () => ({ error: null }),
    ...over,
  }
}

test('欄位還沒建：讀榜單不壞（視為沒有人隱藏、privacy.available 為 false），而且只在 log 記一次', async () => {
  const warns = []
  const svc = createLeaderboardService({ repo: fakeRepo({ listHiddenManagerIds: async () => ({ data: null, error: MISSING }) }), warn: (m) => warns.push(m) })
  const a = await svc.getLeaderboard(A, {})
  const b = await svc.getLeaderboard(A, {})
  for (const out of [a, b]) {
    assert.equal(out.success, true)
    assert.equal(out.privacy.available, false)
    assert.equal(out.listTotal, 8) // 沒有人被隱藏
    assert.equal(out.me.hidden, false)
  }
  assert.equal(warns.length, 1, '不洗版：每個程序只記一次')
  // PostgREST 的 schema 快取版本（PGRST204）與訊息版本都算「欄位不存在」
  for (const error of [{ code: 'PGRST204', message: "Could not find the 'hide_from_leaderboard' column of 'managers' in the schema cache" }, { message: 'column "hide_from_leaderboard" does not exist' }]) {
    const s = createLeaderboardService({ repo: fakeRepo({ listHiddenManagerIds: async () => ({ data: null, error }) }), warn: () => {} })
    assert.equal((await s.getLeaderboard(A, {})).privacy.available, false)
  }
})

test('其他資料庫錯誤不當成「欄位還沒建」：讀隱藏清單失敗（非欄位不存在）回 500', async () => {
  const svc = createLeaderboardService({ repo: fakeRepo({ listHiddenManagerIds: async () => ({ data: null, error: { code: 'XX000', message: 'boom' } }) }), warn: () => {} })
  await assert.rejects(svc.getLeaderboard(A, {}), (e) => e.status === 500)
})

test('隱藏設定：讀取回 { available, hide }；欄位還沒建 available 為 false', async () => {
  assert.deepEqual(await quiet(() => requestScope(() => getRatingPrivacy(B))), { available: true, hide: true })
  assert.deepEqual(await quiet(() => requestScope(() => getRatingPrivacy(A))), { available: true, hide: false })
  const svc = createLeaderboardService({ repo: fakeRepo({ findHideFlag: async () => ({ data: null, error: MISSING }) }), warn: () => {} })
  assert.deepEqual(await svc.getRatingPrivacy(A), { available: false, hide: false })
})

test('隱藏設定：改自己的列（只送 hide_from_leaderboard、以登入者的 id 為條件）；必須是布林；找不到帳號 404', async () => {
  const out = await quiet(() => requestScope(() => setRatingPrivacy(A, true)))
  assert.deepEqual(out, { available: true, hide: true })
  const patch = db.calls.find((c) => c.method === 'PATCH' && c.table === 'managers')
  assert.deepEqual(patch.body, { hide_from_leaderboard: true })
  assert.equal(new Map(patch.params).get('manager_id'), `eq.${A}`)
  for (const bad of ['true', 1, null, undefined, {}]) {
    await assert.rejects(quiet(() => requestScope(() => setRatingPrivacy(A, bad))), (e) => e.status === 400)
  }
  await assert.rejects(quiet(() => requestScope(() => setRatingPrivacy(id(99), true))), (e) => e.status === 404)
})

test('隱藏設定：欄位還沒建回 503「功能尚未啟用」（讀與寫兩個時機），其他錯誤 500', async () => {
  const missingRead = createLeaderboardService({ repo: fakeRepo({ findHideFlag: async () => ({ data: null, error: MISSING }) }), warn: () => {} })
  await assert.rejects(missingRead.setRatingPrivacy(A, true), (e) => e.status === 503 && /功能尚未啟用/.test(e.message))
  const missingWrite = createLeaderboardService({ repo: fakeRepo({ updateHideFlag: async () => ({ error: { code: 'PGRST204', message: "Could not find the 'hide_from_leaderboard' column of 'managers' in the schema cache" } }) }), warn: () => {} })
  await assert.rejects(missingWrite.setRatingPrivacy(A, true), (e) => e.status === 503 && /功能尚未啟用/.test(e.message))
  const boom = createLeaderboardService({ repo: fakeRepo({ updateHideFlag: async () => ({ error: { code: 'XX000', message: 'boom' } }) }), warn: () => {} })
  await assert.rejects(boom.setRatingPrivacy(A, true), (e) => e.status === 500)
})

// ── route 接線 ────────────────────────────────────────────────────────────────────────────
test('排行 route：需要登入（access: session）、不快取（private, no-store）、參數只取 tier／page／pageSize、不用 manager_id 之類的輸入', () => {
  const src = read('../src/app/api/ratings/leaderboard/route.js')
  assert.match(src, /access:\s*'session'/)
  assert.match(src, /'Cache-Control':\s*'private, no-store'/)
  assert.doesNotMatch(src, /max-age/)
  assert.match(src, /getLeaderboard\(userId,/)
  assert.match(src, /searchParams/)
  assert.doesNotMatch(src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n'), /user_id|managerId/)
})

test('隱藏設定 route：需要登入、身分取自 session（不收 user_id）、只讀寫自己、不快取', () => {
  const src = read('../src/app/api/user/rating-privacy/route.js')
  const code = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
  assert.equal((code.match(/access:\s*'session'/g) || []).length, 2) // GET 與 PATCH
  assert.match(code, /setRatingPrivacy\(userId, body\?\.hide\)/)
  assert.match(code, /getRatingPrivacy\(userId\)/)
  assert.doesNotMatch(code, /user_id|body\??\.(manager|user)/)
  assert.match(code, /'Cache-Control': 'no-store'/)
})

// ── 回歸：同一個瀏覽器換帳號、改完隱藏設定再切篩選（PR #527 審查第 1 點）─────────────────────────
// 用真的 route handler 與真的前端 API 模組，中間放一個「照 HTTP 快取規則運作的瀏覽器快取」：
// 快取只以網址為鍵（瀏覽器不會依登入身分分開存），回應允許快取（沒有 no-store）且前端沒帶 cache: 'no-store' 時就沿用舊回應。
test('回歸：同一個瀏覽器先後用兩個帳號、改完隱藏再切篩選，每次的 me／isMe／hidden 都屬於當下登入的人', async () => {
  const { _auth } = await import('../src/lib/server/handler.js')
  const lbRoute = await import('../src/app/api/ratings/leaderboard/route.js')
  const privacyRoute = await import('../src/app/api/user/rating-privacy/route.js')
  const client = await import('../src/lib/client/api/rating.js')
  const origSession = _auth.getSessionUserId
  const dbFetch = globalThis.fetch
  let session = A
  const browserCache = new Map()
  const served = [] // 實際打到伺服器的請求：[登入者, 網址]
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input)
    if (!url.startsWith('/api/')) return dbFetch(input, init) // 伺服器內部對資料庫的請求
    const method = (init.method || 'GET').toUpperCase()
    const bypass = init.cache === 'no-store' || init.cache === 'reload' || init.cache === 'no-cache'
    if (method === 'GET' && !bypass && browserCache.has(url)) return browserCache.get(url).clone()
    served.push([session, url])
    const req = new Request(`http://localhost${url}`, { method, headers: init.headers, body: init.body })
    const mod = url.startsWith('/api/ratings/leaderboard') ? lbRoute : privacyRoute
    const res = await mod[method](req, { params: Promise.resolve({}) })
    const cc = res.headers.get('cache-control') || ''
    if (method === 'GET' && init.cache !== 'no-store' && !/no-store/.test(cc) && /max-age=\d*[1-9]/.test(cc)) browserCache.set(url, res.clone())
    return res
  }
  _auth.getSessionUserId = async () => session
  try {
    await quiet(async () => {
      const a = await client.getLeaderboard()
      assert.deepEqual([a.me.rank, a.players.find((p) => p.isMe)?.name], [1, 'ZZ甲'])

      session = C // 同一個瀏覽器、同一個網址，換成 C 登入
      const c = await client.getLeaderboard()
      assert.deepEqual([c.me.rank, c.me.hidden, c.players.find((p) => p.isMe)?.name], [3, false, 'ZZ丙'], '不能拿到前一個帳號（A）的名次')
      assert.equal(c.players.filter((p) => p.isMe).length, 1)
      const cGold = await client.getLeaderboard({ tier: 'gold' })
      assert.deepEqual([cGold.me.rank, cGold.players.find((p) => p.isMe)?.name], [3, 'ZZ丙'])

      // C 改成隱藏（假資料庫的寫入不會改表，這裡把表改成寫入後的樣子）
      const saved = await client.setRatingPrivacy(true)
      assert.equal(saved.hide, true)
      db.tables.managers = db.tables.managers.map((m) => (m.manager_id === C ? { ...m, hide_from_leaderboard: true } : m))
      for (const tier of [undefined, 'gold', undefined, 'silver']) { // 回到之前讀過的「全部」與「黃金」
        const out = await client.getLeaderboard({ tier })
        assert.equal(out.me.hidden, true, `tier=${tier ?? '全部'}：隱藏設定要是新的`)
        assert.equal(out.me.rank, 3, '隱藏不改變自己的名次')
        assert.equal(out.players.some((p) => p.isMe || p.name === 'ZZ丙'), false, `tier=${tier ?? '全部'}：隱藏後不在列表`)
      }

      session = A // 再換回 A
      const a2 = await client.getLeaderboard()
      assert.deepEqual([a2.me.rank, a2.me.hidden, a2.players.find((p) => p.isMe)?.name], [1, false, 'ZZ甲'])
    })
    // 每一次讀取都真的打到伺服器，而且是以當下登入的人打的
    assert.equal(served.filter(([, u]) => u.startsWith('/api/ratings/leaderboard')).length, 8)
  } finally {
    globalThis.fetch = dbFetch
    _auth.getSessionUserId = origSession
  }
})

test('前端 API：getLeaderboard 每次都帶 cache: no-store（不管參數），不再有 fresh 選項', async () => {
  const client = await import('../src/lib/client/api/rating.js')
  const dbFetch = globalThis.fetch
  const seen = []
  globalThis.fetch = async (input, init = {}) => {
    seen.push([String(input), init.cache])
    return new Response(JSON.stringify({ success: true }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  try {
    await client.getLeaderboard()
    await client.getLeaderboard({ tier: 'gold', page: 2 })
    await client.getLeaderboard({ fresh: false })
  } finally {
    globalThis.fetch = dbFetch
  }
  assert.deepEqual(seen.map(([, c]) => c), ['no-store', 'no-store', 'no-store'])
  assert.doesNotMatch(read('../src/lib/client/api/rating.js'), /fresh/)
})

// ── 回歸：隱藏後最後一頁變空（PR #527 審查第 2 點）────────────────────────────────────────────
const { correctedPage } = await import('../src/lib/shared/ratingLeaderboard.js')
const crowd = (n) => Array.from({ length: n }, (_, i) => ({ manager_id: id(1000 + i), rating: 900 - i, games: 12, last_batch_date: '2027-04-11' }))
const crowdNames = (n) => Array.from({ length: n }, (_, i) => ({ manager_id: id(1000 + i), name: `ZZ${i + 1}`, hide_from_leaderboard: false }))
const hideIds = (ids) => { db.tables.managers = db.tables.managers.map((m) => (ids.includes(m.manager_id) ? { ...m, hide_from_leaderboard: true } : m)) }

test('回歸：共 51 人、第 51 名在第 2 頁選擇隱藏 → 第 2 頁不存在了，回到第 1 頁且有 50 人', async () => {
  db.tables = { manager_ratings: crowd(51), managers: crowdNames(51), manager_rating_history: [] }
  const last = id(1050)
  const before = await call(last, { page: '2' })
  assert.deepEqual([before.page, before.pages, before.listTotal, before.players.length, before.players[0].isMe], [2, 2, 51, 1, true])
  assert.equal(correctedPage(2, before), null, '頁碼有效時不換頁')
  hideIds([last])
  const after2 = await call(last, { page: '2' })
  assert.deepEqual([after2.page, after2.pages, after2.listTotal, after2.players.length], [2, 1, 50, 0]) // 審查時看到的回應
  const target = correctedPage(2, after2)
  assert.equal(target, 1)
  const fixed = await call(last, { page: String(target) })
  assert.deepEqual([fixed.page, fixed.pages, fixed.listTotal, fixed.players.length, fixed.hasMore], [1, 1, 50, 50, false])
  assert.deepEqual([fixed.me.rank, fixed.me.hidden, fixed.players.some((p) => p.isMe)], [51, true, false])
})

test('回歸：連續翻頁時別人隱藏使總頁數縮減（120 → 95 人、每頁 50），停在第 3 頁的人回到第 2 頁；之後往回翻也正常', async () => {
  db.tables = { manager_ratings: crowd(120), managers: crowdNames(120), manager_rating_history: [] }
  const viewer = id(1000)
  const p1 = await call(viewer, {})
  const p2 = await call(viewer, { page: '2' })
  const p3 = await call(viewer, { page: '3' })
  assert.deepEqual([p1.pages, p2.pages, p3.pages, p3.players.length], [3, 3, 3, 20])
  hideIds(Array.from({ length: 25 }, (_, i) => id(1010 + i))) // 第 11～35 名選擇隱藏
  const stale = await call(viewer, { page: '3' })
  assert.deepEqual([stale.pages, stale.listTotal, stale.players.length], [2, 95, 0])
  const target = correctedPage(3, stale)
  assert.equal(target, 2)
  const back = await call(viewer, { page: String(target) })
  assert.deepEqual([back.page, back.pages, back.players.length, back.hasMore], [2, 2, 45, false])
  assert.equal(back.players[back.players.length - 1].rank, 120, '名次仍是全站名次')
  const first = await call(viewer, { page: '1' })
  assert.deepEqual([first.players.length, first.hasMore, correctedPage(1, first)], [50, true, null])
  assert.equal(first.players.some((p) => p.rank >= 11 && p.rank <= 35), false)
})
