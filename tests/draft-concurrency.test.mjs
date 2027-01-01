// #503／#511 整合驗收（併發）：真正的多連線 PostgreSQL 上，同時呼叫選秀／手動登錄的函式，確認鎖與 revision 檢查讓結果一致。
// 需要環境變數 TEST_PG_URL（本機 PostgreSQL，例如 node scripts/local-pg.mjs 啟動）與 pg 套件；沒有就整份略過（CI 預設略過）。
// 每個測試用全新資料庫，不碰既有資料。PGlite 只有單一連線，這份才是真正的併發。
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { seedLeague, seedPlayers } from './pglite-league-fixture.mjs'
import { manualSettings } from './pglite-offline-draft.mjs'
import { realDbP3, realPgAvailable, closeAllRealDbs } from './pg-real-fixture.mjs'

after(() => closeAllRealDbs())
const skip = realPgAvailable() ? false : '沒有設 TEST_PG_URL（與 pg 套件），略過真實 PostgreSQL 併發測試'
const ROUNDS = 3
const TEAMS = 4
const REPEAT = 15
const liveSettings = () => manualSettings({ draft_type: 'Live Draft', live_draft_time: new Date(Date.now() + 3 * 3600_000).toISOString(), live_draft_pick_time: '1 Minute' })
const rosterOf = (P, i) => [P[i], P[4 + 2 * i], P[5 + 2 * i]]
const call = async (c, sql, p) => { try { return (await c.query(sql, p)).rows[0].r } catch (e) { return { ok: false, thrown: e.message } } }
const okCount = (rs) => rs.filter((r) => r?.ok === true).length
const statusOf = async (db, id) => (await db.query('select status::text s from league_statuses where league_id = $1', [id])).rows[0].s

async function world(db) { return { P: await seedPlayers(db, 16, { foreigners: 4, unavailable: 2 }), a: await db.conn(), b: await db.conn() } }
async function liveLeague(db) {
  const l = await seedLeague(db, { teams: TEAMS, weeks: 3, settings: liveSettings() })
  await db.query('select public.draft_init($1, $2, $3::uuid[], null)', [l.leagueId, ROUNDS, l.members])
  return l
}
const nextPick = async (db, id) => (await db.query('select manager_id from draft_picks where league_id = $1 and player_id is null order by pick_number limit 1', [id])).rows[0]?.manager_id
const pickSql = 'select public.draft_make_pick($1, $2, $3) r'

test('併發：輪到的人同時選兩位不同球員，只有 1 個成功、籤表沒有重複球員', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  for (let i = 0; i < REPEAT; i++) {
    const l = await liveLeague(db)
    const cur = await nextPick(db, l.leagueId)
    const rs = await Promise.all([call(a, pickSql, [l.leagueId, cur, P[4]]), call(b, pickSql, [l.leagueId, cur, P[5]])])
    assert.equal(okCount(rs), 1, JSON.stringify(rs))
    assert.equal((await db.query('select count(player_id)::int n from draft_picks where league_id = $1', [l.leagueId])).rows[0].n, 1)
  }
  await db.close()
})

test('併發：輪到的人與沒輪到的人同時搶同一位球員，只有輪到的人成功', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  for (let i = 0; i < REPEAT; i++) {
    const l = await liveLeague(db)
    const cur = await nextPick(db, l.leagueId)
    const other = l.members.find((m) => m !== cur)
    const rs = await Promise.all([call(a, pickSql, [l.leagueId, cur, P[6]]), call(b, pickSql, [l.leagueId, other, P[6]])])
    assert.equal(okCount(rs), 1, JSON.stringify(rs))
    assert.equal((await db.query('select manager_id from draft_picks where league_id = $1 and player_id = $2', [l.leagueId, P[6]])).rows[0].manager_id, cur)
  }
  await db.close()
})

test('併發：選人與選秀引擎 tick 同時，不會有重複球員或跳號', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  for (let i = 0; i < REPEAT; i++) {
    const l = await liveLeague(db)
    const cur = await nextPick(db, l.leagueId)
    await Promise.all([call(a, pickSql, [l.leagueId, cur, P[7]]), call(b, 'select public.draft_tick_league($1, false) r', [l.leagueId])])
    const rows = (await db.query('select pick_number, player_id from draft_picks where league_id = $1 order by pick_number', [l.leagueId])).rows
    const taken = rows.filter((r) => r.player_id)
    assert.equal(new Set(taken.map((r) => r.player_id)).size, taken.length)
    assert.deepEqual(taken.map((r) => r.pick_number), taken.map((_, k) => k + 1), '已選的順位連續，沒有跳號')
  }
  await db.close()
})

// 註：finish_draft_for_league 本身不能重入（對戰表用 random() 重產，同時呼叫兩次會寫出兩份對戰）。
// 目前只有兩個呼叫端，而且都有防線：排程的 update_league_lifecycle（只挑 drafting now，pg_cron 同一個工作不會重疊執行）
// 與手動登錄送出（同一個交易、鎖內檢查草稿狀態，上面「同時送出兩次」已驗證只有一個成功）。所以不測「直接呼叫兩次」。

// ── 手動登錄 ──
async function manualStarted(db, P) {
  const l = await seedLeague(db, { teams: TEAMS, weeks: 3, settings: manualSettings() })
  const st = await call(db, 'select public.offline_draft_start($1, $2, $3::uuid[]) r', [l.leagueId, l.commissioner, l.members])
  assert.equal(st.ok, true, JSON.stringify(st))
  const picks = (await db.query('select manager_id from draft_picks where league_id = $1 order by pick_number', [l.leagueId])).rows
  const slot = new Map(l.members.map((m) => [m, 0]))
  const entries = picks.map((p) => { const k = slot.get(p.manager_id); slot.set(p.manager_id, k + 1); return { managerId: p.manager_id, slot: k + 1, playerId: rosterOf(P, l.members.indexOf(p.manager_id))[k] } })
  return { l, st, entries }
}
const saveSql = 'select public.offline_draft_save($1, $2, $3, $4, $5::jsonb) r'
const submitSql = 'select public.offline_draft_submit($1, $2, $3, $4) r'
const discardSql = 'select public.offline_draft_discard($1, $2, $3, $4) r'

test('併發：同一個 revision 同時儲存兩份內容，1 個成功、1 個 REVISION_CONFLICT，草稿是成功的那份', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  for (let i = 0; i < REPEAT; i++) {
    const { l, st, entries } = await manualStarted(db, P)
    const rs = await Promise.all([call(a, saveSql, [l.leagueId, l.commissioner, st.draftId, st.revision, JSON.stringify(entries)]), call(b, saveSql, [l.leagueId, l.commissioner, st.draftId, st.revision, JSON.stringify(entries.slice(0, 5))])])
    assert.equal(okCount(rs), 1, JSON.stringify(rs))
    assert.ok(rs.some((r) => r.code === 'REVISION_CONFLICT'), JSON.stringify(rs))
    const row = (await db.query('select revision from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0]
    assert.equal(row.revision, st.revision + 1)
  }
  await db.close()
})

test('併發：同時送出與放棄，只有 1 個成功，狀態一致（不會一半送出一半放棄）', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  const wins = { submit: 0, discard: 0 }
  for (let i = 0; i < REPEAT; i++) {
    const { l, st, entries } = await manualStarted(db, P)
    const sv = await call(db, saveSql, [l.leagueId, l.commissioner, st.draftId, st.revision, JSON.stringify(entries)])
    const rs = await Promise.all([call(a, submitSql, [l.leagueId, l.commissioner, st.draftId, sv.revision]), call(b, discardSql, [l.leagueId, l.commissioner, st.draftId, sv.revision])])
    assert.equal(okCount(rs), 1, JSON.stringify(rs))
    const status = await statusOf(db, l.leagueId)
    const draft = (await db.query('select state from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0]
    const picks = (await db.query('select count(*)::int n, count(player_id)::int f from draft_picks where league_id = $1', [l.leagueId])).rows[0]
    if (rs[0].ok) {
      wins.submit++
      assert.equal(status, 'post-draft & pre-season'); assert.equal(draft.state, 'submitted'); assert.deepEqual(picks, { n: 12, f: 12 })
    } else {
      wins.discard++
      assert.equal(status, 'pre-draft'); assert.equal(draft, undefined); assert.deepEqual(picks, { n: 0, f: 0 })
    }
  }
  console.log('送出與放棄各贏幾次', wins)
  await db.close()
})

test('併發：同時送出兩次，只有 1 個成功、waiver 順位與持有不重複', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  for (let i = 0; i < REPEAT; i++) {
    const { l, st, entries } = await manualStarted(db, P)
    const sv = await call(db, saveSql, [l.leagueId, l.commissioner, st.draftId, st.revision, JSON.stringify(entries)])
    const rs = await Promise.all([call(a, submitSql, [l.leagueId, l.commissioner, st.draftId, sv.revision]), call(b, submitSql, [l.leagueId, l.commissioner, st.draftId, sv.revision])])
    assert.equal(okCount(rs), 1, JSON.stringify(rs))
    assert.ok(rs.some((r) => r.code === 'ALREADY_SUBMITTED'), JSON.stringify(rs))
    assert.equal((await db.query('select count(*)::int n from waiver_priority where league_id = $1', [l.leagueId])).rows[0].n, TEAMS)
    assert.equal((await db.query(`select count(*)::int n from league_player_ownership where league_id = $1 and status = 'On Team'`, [l.leagueId])).rows[0].n, TEAMS * ROUNDS)
  }
  await db.close()
})

test('併發：送出與舊 revision 的儲存同時，不會把送出後的名單改掉', { skip }, async () => {
  const db = await realDbP3(); const { P, a, b } = await world(db)
  for (let i = 0; i < REPEAT; i++) {
    const { l, st, entries } = await manualStarted(db, P)
    const sv = await call(db, saveSql, [l.leagueId, l.commissioner, st.draftId, st.revision, JSON.stringify(entries)])
    const other = entries.map((e) => ({ ...e })); [other[0].playerId, other[1].playerId] = [other[1].playerId, other[0].playerId] // 換兩位球員（同樣合法）
    const rs = await Promise.all([call(a, submitSql, [l.leagueId, l.commissioner, st.draftId, sv.revision]), call(b, saveSql, [l.leagueId, l.commissioner, st.draftId, sv.revision, JSON.stringify(other)])])
    const sub = rs[0]
    const picks = (await db.query('select manager_id, player_id from draft_picks where league_id = $1 order by pick_number', [l.leagueId])).rows
    assert.equal(picks.filter((p) => p.player_id).length, sub.ok ? 12 : 0, JSON.stringify(rs.map((r) => r.ok ? 'ok' : r.code)))
    if (sub.ok) {
      // 送出成功：籤表上的球員必須等於送出那一刻（送出前的草稿）的名單，儲存若晚到必須被拒
      const mine = new Map(entries.map((e) => [e.playerId, e.managerId]))
      const theirs = new Map(other.map((e) => [e.playerId, e.managerId]))
      const asEntries = picks.every((p) => mine.get(p.player_id) === p.manager_id)
      const asOther = picks.every((p) => theirs.get(p.player_id) === p.manager_id)
      assert.ok(rs[1].ok ? asOther : asEntries, `籤表與成功的那份草稿一致：${JSON.stringify(rs.map((r) => r.ok ? 'ok' : r.code))}`)
      assert.equal((await db.query('select state from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0].state, 'submitted')
    }
  }
  await db.close()
})

test('併發：同時開始登錄兩次，只有 1 個成功、只有一份草稿與一份籤表', { skip }, async () => {
  const db = await realDbP3(); const { a, b } = await world(db)
  for (let i = 0; i < REPEAT; i++) {
    const l = await seedLeague(db, { teams: TEAMS, weeks: 3, settings: manualSettings() })
    const sql = 'select public.offline_draft_start($1, $2, $3::uuid[]) r'
    const rs = await Promise.all([call(a, sql, [l.leagueId, l.commissioner, l.members]), call(b, sql, [l.leagueId, l.commissioner, l.members])])
    assert.equal(okCount(rs), 1, JSON.stringify(rs))
    assert.equal((await db.query('select count(*)::int n from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0].n, 1)
    assert.equal((await db.query('select count(*)::int n from draft_picks where league_id = $1', [l.leagueId])).rows[0].n, TEAMS * ROUNDS)
  }
  await db.close()
})

test('併發：開始登錄與解除隊伍鎖定同時，結果一致（要嘛草稿存在且仍鎖定，要嘛已解除且沒有草稿）', { skip }, async () => {
  const db = await realDbP3(); const { a, b } = await world(db)
  const seen = new Set()
  for (let i = 0; i < REPEAT; i++) {
    const l = await seedLeague(db, { teams: TEAMS, weeks: 3, settings: manualSettings() })
    const rs = await Promise.all([call(a, 'select public.offline_draft_start($1, $2, $3::uuid[]) r', [l.leagueId, l.commissioner, l.members]), call(b, 'select public.unfinalize_league_teams($1, $2) r', [l.leagueId, l.commissioner])])
    const draft = (await db.query('select count(*)::int n from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0].n
    const locked = (await db.query('select count(*)::int n from league_finalized_status where league_id = $1', [l.leagueId])).rows[0].n
    assert.ok((draft === 1 && locked === 1) || (draft === 0 && locked === 0), `草稿=${draft} 鎖定=${locked} ${JSON.stringify(rs.map((r) => r.ok ? 'ok' : (r.code || r.thrown)))}`)
    seen.add(`${draft}/${locked}`)
  }
  console.log('開始登錄 vs 解除鎖定 觀察到的結果', [...seen])
  await db.close()
})
