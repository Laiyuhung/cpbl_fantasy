import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { PGlite } from '@electric-sql/pglite'
import { installFakeDb } from './fake-postgrest.mjs'
import { createFakeRatingRepo } from './rating-fake-repo.mjs'
import { readRepo } from './pglite-league-fixture.mjs'
import { makeRealDb, realPgAvailable, closeAllRealDbs } from './pg-real-fixture.mjs'

// #484 整季驗證：把「真的資料庫函式 rating_apply_replay（20270166 資料表＋20270170 最新版）」接上「真的結算服務」，
// 用一整季（三個聯盟、十週、含和局與季後賽、含實力分／聯盟強度／錨點拉回）逐日結算，
// 並與記憶體版（rating-fake-repo，既有測試的後端）逐列比對：兩邊必須完全一致。
// 另外直接對 SQL 函式做失敗路徑驗證（stale、交易整個還原、權限、級聯刪除）。拿不到鎖（busy）需要兩條連線：
// 只有設了 TEST_PG_URL 才跑（見 tests/pg-real-fixture.mjs），否則略過。只用隨機 UUID 與 ZZ 假資料，不碰任何真實資料。
// 之前 rating-migration.test.mjs 只能用正規表示式固定 SQL 的文字，函式從來沒有在 repo 的測試裡真的執行過。

const fakeDb = installFakeDb()
after(async () => { fakeDb.restore(); await closeAllRealDbs() })
const { createSettleRatings, historyFromDb } = await import('../src/lib/server/domains/rating/service.js')
const { RATING_SEASON_START } = await import('../src/lib/shared/ratingInputs.js')

// ── 夾具：只放結算會用到的最小資料庫 ─────────────────────────────────
const ROLES = ['anon', 'authenticated', 'service_role']
const ROLES_SQL = ROLES.map((r) => `do $$ begin if not exists (select 1 from pg_roles where rolname = '${r}') then create role ${r} nologin; end if; end $$;`).join('\n')
// 模擬 Supabase 在 public schema 的預設授權（新建的資料表、函式、序列自動授權給三個角色）。沒有這些行的話，migration 裡的 revoke 被拿掉也不會被發現（#558 審查）。
// 序列也要模擬：manager_rating_history.id 是 identity 欄位，它的序列同樣吃預設授權（見下方「已知缺口」測試）。
// 副作用：預設授權會把權限先全給 service_role，migration 自己的 grant 被遮住，所以另有一個「沒有預設授權」的夾具專門驗證 grant（見下方權限測試）。
const SUPABASE_DEFAULTS_SQL = `
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
`
const schemaSql = (defaults) => `${ROLES_SQL}${defaults ? SUPABASE_DEFAULTS_SQL : ''}
create table if not exists public.schema_migrations (version text primary key, applied_at timestamptz not null default now());
create table public.managers (manager_id uuid primary key, name text not null default 'ZZ');
`
const MIG_TABLES = readRepo('supabase/migrations/20270166_rating_tables.sql')
const MIG_SKILL = readRepo('supabase/migrations/20270170_rating_history_skill_columns.sql')
const setup = async (db, managerIds, { defaults = true } = {}) => {
  await db.exec(schemaSql(defaults))
  for (const id of managerIds) await db.query('insert into public.managers (manager_id) values ($1)', [id])
  await db.exec(MIG_TABLES)
  await db.exec(MIG_SKILL)
}

const HISTORY_SQL = `select id::float8 as id, matchup_id, manager_id, opponent_id, league_id, week_number, to_char(batch_date, 'YYYY-MM-DD') as batch_date,
  rating_before, rating_after, games_before, expected, score, k, delta, playoff, scoring_type, result, fingerprint, lsi_multiplier, anchor_pull
  from public.manager_rating_history`
const RATINGS_SQL = `select manager_id, rating, games, to_char(last_batch_date, 'YYYY-MM-DD') as last_batch_date from public.manager_ratings order by manager_id`

/** 與 src/lib/server/domains/rating/repo.js 同介面：歷史與戰績分存在真的資料庫，其餘讀取沿用記憶體假資料 */
function sqlBackedRepo(base, db) {
  const wrapped = Object.create(base)
  wrapped.listHistory = async (fromDate) => {
    const { rows } = await db.query(`${HISTORY_SQL} where batch_date >= $1::date order by batch_date, matchup_id, manager_id`, [fromDate])
    return { data: rows, error: null }
  }
  wrapped.listRatings = async () => ({ data: (await db.query(RATINGS_SQL)).rows, error: null })
  wrapped.applyReplay = async ({ expectedCount, expectedMaxId, fromDate, history, upsert, remove }) => {
    try {
      const { rows } = await db.query('select public.rating_apply_replay($1, $2, $3::date, $4::jsonb, $5::jsonb, $6::jsonb) as r', [
        expectedCount, expectedMaxId, fromDate, JSON.stringify(history), JSON.stringify(upsert), JSON.stringify(remove),
      ])
      return { data: rows[0].r, error: null }
    } catch (e) {
      return { data: null, error: { message: e.message } }
    }
  }
  return wrapped
}

// ── 一整季的假資料（決定性：固定亂數種子）─────────────────────────────
const mulberry = (seed) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const uuid = (ns, n) => `${ns}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const LEAGUES = [{ id: uuid('a', 1), size: 8 }, { id: uuid('a', 2), size: 8 }, { id: uuid('a', 3), size: 6 }]
const WEEKS = 10
const PLAYOFF_FROM = 9
const DAY = 86400_000
const weekEnd = (w) => new Date(Date.UTC(2027, 3, 11) + w * 7 * DAY).toISOString().slice(0, 10) // 第 0 週 04-11（週日）
const weekStart = (w) => new Date(Date.UTC(2027, 3, 5) + w * 7 * DAY).toISOString().slice(0, 10)
const afterEnd = (w) => new Date(`${weekEnd(w)}T16:30:00Z`) // 結束隔天台灣 00:30
const rosterOf = (bat) => ({ C: 1, '1B': 1, '2B': 1, '3B': 1, SS: 1, OF: bat - 5, Util: 1, SP: 2, RP: 2, P: 2, BN: 3, Minor: 1 })

function season(seed = 7) {
  const rnd = mulberry(seed)
  const managers = []
  const members = []
  const byLeague = new Map()
  let n = 0
  const shared = uuid('b', 999) // 同時在兩個聯盟的玩家：同一天兩場都用同一個起始分
  managers.push(shared)
  for (const L of LEAGUES) {
    const ids = []
    for (let i = 0; i < L.size; i++) { const id = uuid('b', ++n); managers.push(id); ids.push(id) }
    if (L.id === LEAGUES[0].id) ids[0] = shared
    else if (L.id === LEAGUES[1].id) ids[1] = shared
    byLeague.set(L.id, ids)
    for (const m of ids) members.push({ league_id: L.id, manager_id: m })
  }
  const matchups = []
  const weekly = []
  let mid = 0
  for (let w = 0; w < WEEKS; w++) {
    for (const L of LEAGUES) {
      const ids = byLeague.get(L.id)
      const order = [...ids].sort(() => rnd() - 0.5)
      for (let i = 0; i + 1 < order.length; i += 2) {
        const tie = rnd() < 0.08
        const aWins = rnd() < 0.5
        const sa = tie ? 5 : aWins ? 6 + Math.floor(rnd() * 4) : 1 + Math.floor(rnd() * 4)
        matchups.push({
          id: uuid('c', ++mid), league_id: L.id, week_number: w + 1, week_type: w + 1 >= PLAYOFF_FROM ? 'playoffs' : 'regular_season',
          end_date: weekEnd(w), manager_id_a: order[i], manager_id_b: order[i + 1],
          winner_manager_id: tie ? null : aWins ? order[i] : order[i + 1], is_tie: tie, score_a: sa, score_b: 10 - sa, tie_categories_count: tie ? 2 : 0,
        })
      }
      ids.forEach((m, k) => weekly.push({
        league_id: L.id, manager_id: m, week_start: weekStart(w), week_end: weekEnd(w),
        b_pa: 30, b_ab: 25, b_hr: Math.floor(rnd() * 9), b_rbi: Math.floor(rnd() * 15), b_sb: Math.floor(rnd() * 5), b_avg: 0.18 + rnd() * 0.15, b_r: Math.floor(rnd() * 14),
        p_outs: 30, p_k: Math.floor(rnd() * 25), p_w: Math.floor(rnd() * 4), p_era: 2 + rnd() * 5, p_whip: 0.9 + rnd() * 0.9, p_qs: Math.floor(rnd() * 3),
      }))
    }
  }
  const rosters = Object.fromEntries(LEAGUES.map((L) => [L.id, rosterOf(9)]))
  const scoring = { [LEAGUES[0].id]: 'Head-to-Head', [LEAGUES[1].id]: 'One Win', [LEAGUES[2].id]: 'Fantasy Points' }
  return { managers, matchups, weekly, members, rosters, scoring }
}

const ON = async () => ({ value: true, error: null })
const fakeRepoOf = (w, matchups = w.matchups) => createFakeRatingRepo({ matchups, weekly: w.weekly, members: w.members, rosters: w.rosters, scoring: w.scoring })

const snap = (history, ratings) => JSON.stringify({
  h: history.map(({ id, settled_at, ...r }) => r).sort((a, b) => (`${a.batch_date}|${a.matchup_id}|${a.manager_id}` < `${b.batch_date}|${b.matchup_id}|${b.manager_id}` ? -1 : 1)),
  r: ratings.map(({ updated_at, ...r }) => r).sort((a, b) => (a.manager_id < b.manager_id ? -1 : 1)),
})
const sqlState = async (db) => ({ history: (await db.query(`${HISTORY_SQL} order by batch_date, matchup_id, manager_id`)).rows, ratings: (await db.query(RATINGS_SQL)).rows })
/** 兩份快照不同時，指出第一個差異的列與欄位（比整串字串好讀） */
// 數字容差 1e-9：與服務判斷「已存的列與重放結果相同」的標準一致（sameRow）；修正後的整批改寫與從頭重放只會差浮點加總順序（約 1e-14）。
const same = (p, q, tol) => (typeof p === 'number' && typeof q === 'number' ? Math.abs(p - q) <= tol : JSON.stringify(p) === JSON.stringify(q))
const firstDiff = (x, y, tol = 0) => {
  const [a, b] = [JSON.parse(x), JSON.parse(y)]
  for (const part of ['h', 'r']) {
    if (a[part].length !== b[part].length) return `${part} 列數不同：${a[part].length} vs ${b[part].length}`
    for (let i = 0; i < a[part].length; i++) {
      const cols = Object.keys(a[part][i]).filter((k) => !same(a[part][i][k], b[part][i][k], tol))
      if (cols.length) return `${part}[${i}] ${a[part][i].batch_date ?? ''} ${a[part][i].matchup_id ?? a[part][i].manager_id}：` + cols.map((k) => `${k} ${a[part][i][k]} vs ${b[part][i][k]}`).join('；')
    }
  }
  return '相同'
}
const memSnap = (repo) => snap(repo.state.history, repo.state.ratings)
const sqlSnap = async (db) => { const s = await sqlState(db); return snap(s.history, s.ratings) }

async function freshPglite(w) {
  const db = new PGlite()
  await setup(db, w.managers)
  return db
}
const settleWith = (repo) => createSettleRatings({ repo, readFlagFn: ON })

// ── 整季逐日結算：SQL 版與記憶體版逐列一致 ────────────────────────────
test('整季逐日結算（10 週、3 個聯盟、和局與季後賽、實力分）：真的 SQL 與記憶體版逐列完全一致，而且守恆', async () => {
  const w = season()
  const db = await freshPglite(w)
  const mem = fakeRepoOf(w)
  const sql = sqlBackedRepo(fakeRepoOf(w), db)
  const settleMem = settleWith(mem)
  const settleSql = settleWith(sql)
  for (let wk = 0; wk < WEEKS; wk++) {
    const [a, b] = [await settleMem({ now: afterEnd(wk) }), await settleSql({ now: afterEnd(wk) })]
    assert.equal(a.ok, true, `記憶體版第 ${wk} 週：${a.error}`)
    assert.equal(b.ok, true, `SQL 版第 ${wk} 週：${b.error}`)
    assert.equal(await sqlSnap(db), memSnap(mem), `第 ${wk} 週結算後兩邊不一致`)
  }
  const s = await sqlState(db)
  const players = new Set(w.matchups.flatMap((m) => [m.manager_id_a, m.manager_id_b]))
  assert.equal(s.ratings.length, players.size, '每位有對戰的玩家都有一列')
  assert.equal(s.history.length, w.matchups.length * 2, '每場對戰雙方各一列')
  // 守恆：平均恆為 500（對戰零和、K 對稱、拉回量總和為 0）
  const total = s.ratings.reduce((x, r) => x + r.rating, 0)
  assert.ok(Math.abs(total - 500 * s.ratings.length) < 1e-6, `總和 ${total} ≠ 500 × ${s.ratings.length}`)
  // 實力分真的有作用：兩個新欄位在資料庫裡有非預設值，且同一天拉回量總和為 0
  assert.ok(s.history.some((r) => r.lsi_multiplier !== 1), '有聯盟強度倍率')
  assert.ok(s.history.some((r) => r.anchor_pull !== 0), '有錨點拉回')
  for (const d of new Set(s.history.map((r) => r.batch_date))) {
    const pull = s.history.filter((r) => r.batch_date === d).reduce((x, r) => x + r.anchor_pull, 0)
    assert.ok(Math.abs(pull) < 1e-9, `${d} 拉回量總和應為 0（${pull}）`)
  }
  // 每列的結果與分數變動自洽：每場對戰雙方 delta 恰好相反
  const byMatch = new Map()
  for (const r of s.history) byMatch.set(r.matchup_id, [...(byMatch.get(r.matchup_id) || []), r])
  for (const [id, rows] of byMatch) {
    assert.equal(rows.length, 2, id)
    assert.ok(Math.abs(rows[0].delta + rows[1].delta) < 1e-9, `${id} 雙方 delta 應相反`)
  }
  await db.close()
})

test('一次整批結算 = 逐日結算：最後結果完全相同（SQL 版）', async () => {
  const w = season(11)
  const daily = await freshPglite(w)
  const once = await freshPglite(w)
  const sDaily = settleWith(sqlBackedRepo(fakeRepoOf(w), daily))
  for (let wk = 0; wk < WEEKS; wk++) assert.equal((await sDaily({ now: afterEnd(wk) })).ok, true)
  assert.equal((await settleWith(sqlBackedRepo(fakeRepoOf(w), once))({ now: afterEnd(WEEKS - 1) })).ok, true)
  assert.equal(await sqlSnap(daily), await sqlSnap(once))
  await daily.close()
  await once.close()
})

test('冪等：結算完再跑一次，資料庫一列都不動（id、內容都相同），不同種子的賽季也一樣', async () => {
  for (const seed of [1, 2, 3]) {
    const w = season(seed)
    const db = await freshPglite(w)
    const settle = settleWith(sqlBackedRepo(fakeRepoOf(w), db))
    assert.equal((await settle({ now: afterEnd(WEEKS - 1) })).ok, true)
    const before = JSON.stringify(await sqlState(db))
    const again = await settle({ now: afterEnd(WEEKS - 1) })
    assert.equal(again.ok, true)
    assert.equal(JSON.stringify(await sqlState(db)), before, `種子 ${seed}：第二次結算改動了資料`)
    await db.close()
  }
})

test('分數被修正（第 4 週某場的勝負被改判）：從該週起整批改寫，之前的週原封不動，結果等於用修正後資料從頭重放', async () => {
  const w = season(5)
  const db = await freshPglite(w)
  const fake = fakeRepoOf(w)
  const settle = settleWith(sqlBackedRepo(fake, db))
  assert.equal((await settle({ now: afterEnd(WEEKS - 1) })).ok, true)
  const before = await sqlState(db)

  const FIX_WEEK = 3
  const target = w.matchups.find((m) => m.week_number === FIX_WEEK + 1 && !m.is_tie)
  const flipped = { ...target, winner_manager_id: target.winner_manager_id === target.manager_id_a ? target.manager_id_b : target.manager_id_a, score_a: target.score_b, score_b: target.score_a }
  fake.state.matchups = fake.state.matchups.map((m) => (m.id === target.id ? flipped : m))
  const out = await settle({ now: afterEnd(WEEKS - 1) })
  assert.equal(out.ok, true)

  const after_ = await sqlState(db)
  const untouched = (s) => s.history.filter((r) => r.batch_date < weekEnd(FIX_WEEK)).map((r) => JSON.stringify(r))
  assert.deepEqual(untouched(after_), untouched(before), '修正週之前的歷史（含 id）完全不動')
  assert.notEqual(JSON.stringify(after_.history.filter((r) => r.batch_date >= weekEnd(FIX_WEEK))), JSON.stringify(before.history.filter((r) => r.batch_date >= weekEnd(FIX_WEEK))), '修正週起的歷史有改寫')

  const w2 = { ...w, matchups: w.matchups.map((m) => (m.id === target.id ? flipped : m)) }
  const fresh = await freshPglite(w2)
  assert.equal((await settleWith(sqlBackedRepo(fakeRepoOf(w2), fresh))({ now: afterEnd(WEEKS - 1) })).ok, true)
  { const [x, y] = [await sqlSnap(db), await sqlSnap(fresh)]; assert.equal(firstDiff(x, y, 1e-9), '相同', '與用修正後資料從頭重放的結果一致（容差 1e-9）') }
  assert.ok(Math.abs((await sqlState(db)).ratings.reduce((x, r) => x + r.rating, 0) - 500 * before.ratings.length) < 1e-6, '修正後仍守恆')
  await db.close()
  await fresh.close()
})

test('對戰被取消定案（之後不再可結算）：該玩家的戰績分列被移除，歷史跟著整批改寫，沒有殘留', async () => {
  const w = season(9)
  const db = await freshPglite(w)
  const fake = fakeRepoOf(w)
  const settle = settleWith(sqlBackedRepo(fake, db))
  assert.equal((await settle({ now: afterEnd(WEEKS - 1) })).ok, true)
  const victimMatch = w.matchups.find((m) => m.week_number === 1)
  // 把這場改成未定案（沒有勝者也不是和局）：重放時不再計入
  fake.state.matchups = fake.state.matchups.map((m) => (m.id === victimMatch.id ? { ...m, winner_manager_id: null, is_tie: false } : m))
  assert.equal((await settle({ now: afterEnd(WEEKS - 1) })).ok, true)
  const s = await sqlState(db)
  assert.equal(s.history.filter((r) => r.matchup_id === victimMatch.id).length, 0)
  assert.equal(s.history.length, (w.matchups.length - 1) * 2)
  assert.ok(Math.abs(s.ratings.reduce((x, r) => x + r.rating, 0) - 500 * s.ratings.length) < 1e-6)
  await db.close()
})

// ── 直接對 SQL 函式：失敗路徑 ─────────────────────────────────────
const M1 = uuid('d', 1)
const M2 = uuid('d', 2)
const LG = uuid('e', 1)
const histRow = (over = {}) => ({
  matchup_id: uuid('f', 1), manager_id: M1, opponent_id: M2, league_id: LG, week_number: 1, batch_date: '2027-04-12',
  rating_before: 500, rating_after: 518, games_before: 0, expected: 0.5, score: 1, k: 36, delta: 18, playoff: false, scoring_type: 'Head-to-Head', result: 'win', fingerprint: 'fp', ...over,
})
const apply = async (db, { count = 0, maxId = 0, from = '2027-04-12', history = [], upsert = [], remove = [] } = {}) => (await db.query('select public.rating_apply_replay($1, $2, $3::date, $4::jsonb, $5::jsonb, $6::jsonb) as r', [count, maxId, from, JSON.stringify(history), JSON.stringify(upsert), JSON.stringify(remove)])).rows[0].r
const miniDb = async (opts) => { const db = new PGlite(); await setup(db, [M1, M2], opts); return db }
const counts = async (db) => (await db.query('select (select count(*)::int from public.manager_rating_history) as h, (select count(*)::int from public.manager_ratings) as r')).rows[0]

test('SQL 函式：正常寫入一批，回傳筆數；缺省的 lsi_multiplier／anchor_pull 用預設值 1 與 0（舊版網站程式照樣能呼叫）', async () => {
  const db = await miniDb()
  const r = await apply(db, { history: [histRow()], upsert: [{ manager_id: M1, rating: 518, games: 1, last_batch_date: '2027-04-12' }] })
  assert.deepEqual(r, { status: 'applied', deleted: 0, inserted: 1, upserted: 1, removed: 0 })
  const row = (await db.query('select lsi_multiplier, anchor_pull, playoff from public.manager_rating_history')).rows[0]
  assert.deepEqual(row, { lsi_multiplier: 1, anchor_pull: 0, playoff: false })
  await db.close()
})

test('SQL 函式：讀取指紋不符（列數或最大 id 不同）回傳 stale，而且資料表一列都沒動', async () => {
  const db = await miniDb()
  await apply(db, { history: [histRow()], upsert: [{ manager_id: M1, rating: 518, games: 1, last_batch_date: '2027-04-12' }] })
  const before = JSON.stringify(await sqlState(db))
  const maxId = (await db.query('select max(id)::int m from public.manager_rating_history')).rows[0].m
  for (const args of [{ count: 0, maxId: 0 }, { count: 1, maxId: maxId + 1 }, { count: 2, maxId }]) {
    const r = await apply(db, { ...args, history: [histRow({ rating_after: 1 })], upsert: [{ manager_id: M2, rating: 1, games: 1, last_batch_date: '2027-04-12' }] })
    assert.deepEqual(r, { status: 'stale' })
  }
  assert.equal(JSON.stringify(await sqlState(db)), before)
  await db.close()
})

test('SQL 函式：寫到一半出錯（結果值不合法、重複鍵、結算日早於起始日），整個交易還原：刪掉的歷史還在、戰績分沒被改', async () => {
  const db = await miniDb()
  await apply(db, { history: [histRow()], upsert: [{ manager_id: M1, rating: 518, games: 1, last_batch_date: '2027-04-12' }] })
  const before = JSON.stringify(await sqlState(db))
  const maxId = (await db.query('select max(id)::int m from public.manager_rating_history')).rows[0].m
  const args = { count: 1, maxId }
  const upsert = [{ manager_id: M1, rating: 999, games: 9, last_batch_date: '2027-04-12' }]
  const bad = [
    ['result 不在 win／tie／loss', { history: [histRow(), histRow({ matchup_id: uuid('f', 2), result: 'xx' })] }],
    ['同一場同一人重複', { history: [histRow(), histRow()] }],
    // 這一項在 delete 之前就拋錯（函式一開頭先檢查結算日），所以只驗證「拋錯時資料不動」，不驗證 delete 的還原；
    // 真正驗 delete（與 insert、upsert）被還原的是下面其他案例：重複鍵、外鍵、result 不合法、以及 remove 不是 uuid。
    ['結算日早於起始日（在 delete 之前就拋錯）', { history: [histRow({ batch_date: '2027-04-05' })] }],
    ['玩家不存在（外鍵）', { history: [histRow({ manager_id: uuid('9', 9) })] }],
    // 合法的 history 與 upsert（戰績分 999）都已寫進去，最後一步 remove 的值不是 uuid 才拋錯：整個交易必須把前面的 delete／insert／upsert 全部還原
    ['remove 不是 uuid（錯誤發生在 upsert 之後）', { history: [histRow()], remove: ['not-a-uuid'] }],
  ]
  for (const [name, extra] of bad) {
    await assert.rejects(() => apply(db, { ...args, upsert, ...extra }), name)
    assert.equal(JSON.stringify(await sqlState(db)), before, `${name}：資料表應完全不變`)
  }
  await db.close()
})

test('SQL 函式：fromDate 為 null 只更新 manager_ratings、不動歷史；remove 會移除玩家；upsert 是新增或更新', async () => {
  const db = await miniDb()
  await apply(db, { history: [histRow()], upsert: [{ manager_id: M1, rating: 518, games: 1, last_batch_date: '2027-04-12' }, { manager_id: M2, rating: 482, games: 1, last_batch_date: '2027-04-12' }] })
  const maxId = (await db.query('select max(id)::int m from public.manager_rating_history')).rows[0].m
  const r = await apply(db, { count: 1, maxId, from: null, upsert: [{ manager_id: M1, rating: 530, games: 2, last_batch_date: '2027-04-19' }], remove: [M2] })
  assert.deepEqual(r, { status: 'applied', deleted: 0, inserted: 0, upserted: 1, removed: 1 })
  assert.equal((await counts(db)).h, 1)
  const rows = (await db.query('select manager_id, rating, games from public.manager_ratings')).rows
  assert.deepEqual(rows, [{ manager_id: M1, rating: 530, games: 2 }])
  await db.close()
})

test('SQL 函式：刪除只動結算日 ≥ fromDate 的歷史；玩家帳號被刪除時，他的戰績分與歷史級聯刪除', async () => {
  const db = await miniDb()
  await apply(db, { history: [histRow({ batch_date: '2027-04-12' }), histRow({ matchup_id: uuid('f', 2), batch_date: '2027-04-19' })], upsert: [{ manager_id: M1, rating: 520, games: 2, last_batch_date: '2027-04-19' }] })
  const maxId = (await db.query('select max(id)::int m from public.manager_rating_history')).rows[0].m
  const r = await apply(db, { count: 2, maxId, from: '2027-04-19', history: [histRow({ matchup_id: uuid('f', 3), batch_date: '2027-04-19' })] })
  assert.equal(r.deleted, 1)
  assert.deepEqual((await db.query(`select to_char(batch_date,'YYYY-MM-DD') d from public.manager_rating_history order by id`)).rows.map((x) => x.d), ['2027-04-12', '2027-04-19'])
  await db.query('delete from public.managers where manager_id = $1', [M1])
  assert.deepEqual(await counts(db), { h: 0, r: 0 })
  await db.close()
})

test('權限：在模擬 Supabase 預設授權的前提下，anon／authenticated 不能執行函式、不能讀寫兩張表；service_role 能執行並有四種資料表權限；RLS 開啟', async () => {
  const db = await miniDb()
  const fn = 'public.rating_apply_replay(bigint,bigint,date,jsonb,jsonb,jsonb)'
  const can = async (role, sql) => (await db.query(sql.replace('$R', role))).rows[0].ok
  for (const role of ['anon', 'authenticated']) {
    assert.equal(await can(role, `select has_function_privilege('$R', '${fn}', 'execute') as ok`), false, `${role} 不能執行`)
    for (const t of ['manager_ratings', 'manager_rating_history']) {
      for (const p of ['select', 'insert', 'update', 'delete']) assert.equal(await can(role, `select has_table_privilege('$R', 'public.${t}', '${p}') as ok`), false, `${role} 不能 ${p} ${t}`)
    }
  }
  assert.equal(await can('service_role', `select has_function_privilege('$R', '${fn}', 'execute') as ok`), true)
  for (const t of ['manager_ratings', 'manager_rating_history']) {
    for (const p of ['select', 'insert', 'update', 'delete']) assert.equal(await can('service_role', `select has_table_privilege('$R', 'public.${t}', '${p}') as ok`), true, `service_role 要有 ${p} ${t}`)
  }
  // RLS 開啟
  const rls = (await db.query(`select relname, relrowsecurity from pg_class where relname in ('manager_ratings','manager_rating_history') order by relname`)).rows
  assert.deepEqual(rls.map((r) => r.relrowsecurity), [true, true])
  await db.close()
})

// 已知缺口（#558 審查 C2）：identity 序列沒有 revoke，anon／authenticated 可取用（風險：只能消耗 id，不能讀寫資料），待另開 migration 處理。
// 20270166 只對兩張「資料表」revoke，沒有對 manager_rating_history.id 背後的 identity 序列 revoke；Supabase 的預設授權涵蓋序列，
// 所以在模擬預設授權的夾具裡，anon／authenticated 對序列有 usage／select／update（可以 nextval 把 id 往前推、setval 改號碼，但讀寫不到兩張表）。
// 這個測試如實記錄「目前」的權限，不是期望值：另開 migration 補上 revoke 之後，這裡會失敗，屆時把斷言改成 false 並移除「已知缺口」字樣。
// service_role 的 true 是「模擬預設授權」的結果，不是 migration 自己授予的（沒有預設授權時 service_role 對序列沒有任何權限，也不需要：函式是 SECURITY DEFINER）。
// PGlite 與真實 PostgreSQL 實測結果相同（真實 PostgreSQL 版本見下方併發測試區）。
const SEQ_PRIVS = ['usage', 'select', 'update']
const seqPrivileges = async (db) => {
  const out = {}
  for (const role of ROLES) {
    out[role] = {}
    for (const p of SEQ_PRIVS) {
      out[role][p] = (await db.query(`select has_sequence_privilege($1, pg_get_serial_sequence('public.manager_rating_history', 'id'), $2) as ok`, [role, p])).rows[0].ok
    }
  }
  return out
}
const SEQ_GAP_NOW = Object.fromEntries(ROLES.map((r) => [r, { usage: true, select: true, update: true }]))
const assertSeqGap = async (db) => {
  const { rows } = await db.query(`select pg_get_serial_sequence('public.manager_rating_history', 'id') as seq`)
  assert.equal(rows[0].seq, 'public.manager_rating_history_id_seq', 'id 背後的 identity 序列')
  assert.deepEqual(await seqPrivileges(db), SEQ_GAP_NOW, '已知缺口的現況改變了：若是另開 migration 補了 revoke，請把 anon／authenticated 改成 false 並移除「已知缺口」字樣')
}

test('已知缺口：identity 序列沒有 revoke，anon／authenticated 可取用（風險：只能消耗 id，不能讀寫資料），待另開 migration 處理（模擬預設授權；service_role 的權限也來自預設授權）', async () => {
  const db = await miniDb()
  await assertSeqGap(db)
  await db.close()
})

test('權限：migration 自己授予 service_role 的權限（沒有預設授權的夾具）：兩張表四種權限與函式執行權；anon／authenticated 仍然全部沒有', async () => {
  const db = await miniDb({ defaults: false })
  const fn = 'public.rating_apply_replay(bigint,bigint,date,jsonb,jsonb,jsonb)'
  const can = async (sql) => (await db.query(sql)).rows[0].ok
  for (const t of ['manager_ratings', 'manager_rating_history']) {
    for (const p of ['select', 'insert', 'update', 'delete']) {
      assert.equal(await can(`select has_table_privilege('service_role', 'public.${t}', '${p}') as ok`), true, `migration 要授予 service_role ${p} ${t}`)
      for (const role of ['anon', 'authenticated']) assert.equal(await can(`select has_table_privilege('${role}', 'public.${t}', '${p}') as ok`), false, `${role} 不能 ${p} ${t}`)
    }
  }
  assert.equal(await can(`select has_function_privilege('service_role', '${fn}', 'execute') as ok`), true, 'migration 要授予 service_role 執行函式')
  for (const role of ['anon', 'authenticated']) assert.equal(await can(`select has_function_privilege('${role}', '${fn}', 'execute') as ok`), false, `${role} 不能執行`)
  await db.close()
})

test('函式屬性：SECURITY DEFINER 且固定 search_path = public, pg_temp（以資料庫目錄驗證；超級使用者執行時看不出差別）', async () => {
  const db = await miniDb()
  const { rows } = await db.query(`select prosecdef, proconfig from pg_proc where proname = 'rating_apply_replay' and pronamespace = 'public'::regnamespace`)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].prosecdef, true, '要是 SECURITY DEFINER')
  assert.ok((rows[0].proconfig || []).some((c) => /^search_path=public, pg_temp$/.test(c)), `search_path 要固定（實際：${JSON.stringify(rows[0].proconfig)}）`)
  await db.close()
})

test('資料表約束：新帳號起點 500；(matchup_id, manager_id) 唯一；result 只能是 win／tie／loss', async () => {
  const db = await miniDb()
  await db.query('insert into public.manager_ratings (manager_id) values ($1)', [M1])
  const def = (await db.query('select rating, games from public.manager_ratings')).rows[0]
  assert.deepEqual(def, { rating: 500, games: 0 })
  await assert.rejects(() => db.query(`insert into public.manager_rating_history (matchup_id, manager_id, opponent_id, league_id, week_number, batch_date, rating_before, rating_after, games_before, expected, score, k, delta, scoring_type, result, fingerprint)
    values ($1,$2,$3,$4,1,'2027-04-12',500,500,0,0.5,0.5,24,0,'Head-to-Head','draw','x')`, [uuid('f', 1), M1, M2, LG]))
  await db.close()
})

// ── 真的多連線 PostgreSQL：拿不到鎖（busy）、兩個結算同時寫 ─────────────
const skipReal = realPgAvailable() ? false : '沒有設 TEST_PG_URL（與 pg 套件），略過真實 PostgreSQL 併發測試'
const realMini = () => makeRealDb((db) => setup(db, [M1, M2]))
const callOn = async (c, args) => (await c.query('select public.rating_apply_replay($1, $2, $3::date, $4::jsonb, $5::jsonb, $6::jsonb) as r', [args.count ?? 0, args.maxId ?? 0, args.from ?? '2027-04-12', JSON.stringify(args.history ?? []), JSON.stringify(args.upsert ?? []), JSON.stringify(args.remove ?? [])])).rows[0].r

test('真實 PostgreSQL：另一個結算正在寫（持有 advisory lock）→ 回傳 busy、不寫入、不排隊；鎖放掉後正常寫入', { skip: skipReal }, async () => {
  const db = await realMini()
  const holder = await db.conn()
  const caller = await db.conn()
  await holder.query('begin')
  assert.equal((await holder.query(`select pg_try_advisory_xact_lock(hashtext('rating-settle')::bigint) as ok`)).rows[0].ok, true)
  const t0 = Date.now()
  const busy = await callOn(caller, { history: [histRow()], upsert: [{ manager_id: M1, rating: 518, games: 1, last_batch_date: '2027-04-12' }] })
  assert.deepEqual(busy, { status: 'busy' })
  assert.ok(Date.now() - t0 < 2000, '不排隊等鎖')
  assert.deepEqual(await counts(db), { h: 0, r: 0 })
  await holder.query('rollback')
  const ok = await callOn(caller, { history: [histRow()], upsert: [{ manager_id: M1, rating: 518, games: 1, last_batch_date: '2027-04-12' }] })
  assert.equal(ok.status, 'applied')
  await db.close()
})

test('真實 PostgreSQL：兩個結算同時寫同一份舊指紋 → 恰好一個 applied，另一個是 busy 或 stale，資料只寫一次', { skip: skipReal }, async () => {
  for (let i = 0; i < 10; i++) {
    const db = await realMini()
    const [a, b] = [await db.conn(), await db.conn()]
    const args = { history: [histRow()], upsert: [{ manager_id: M1, rating: 518, games: 1, last_batch_date: '2027-04-12' }] }
    const rs = await Promise.all([callOn(a, args), callOn(b, args)])
    assert.equal(rs.filter((r) => r.status === 'applied').length, 1, JSON.stringify(rs))
    assert.ok(rs.every((r) => ['applied', 'busy', 'stale'].includes(r.status)), JSON.stringify(rs))
    assert.deepEqual(await counts(db), { h: 1, r: 1 })
    await db.close()
  }
})

test('真實 PostgreSQL：已知缺口（identity 序列沒有 revoke，anon／authenticated 可取用），權限與 PGlite 完全相同', { skip: skipReal }, async () => {
  const db = await realMini()
  await assertSeqGap(db)
  await db.close()
})

test('historyFromDb 能讀回資料庫的列（日期是字串、數字是 number）：服務與 SQL 的型別對得上', async () => {
  const db = await miniDb()
  await apply(db, { history: [histRow()], upsert: [] })
  const { rows } = await db.query(HISTORY_SQL)
  const h = historyFromDb(rows[0])
  assert.equal(typeof h.batchDate, 'string')
  assert.equal(h.ratingAfter, 518)
  assert.equal(h.lsiMultiplier, 1)
  assert.equal(RATING_SEASON_START <= '2027-04-12', true)
  await db.close()
})
