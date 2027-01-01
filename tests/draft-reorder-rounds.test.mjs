// #511 盟主決定：每一輪都可以自訂順序（migration 20270183 draft_reorder_rounds）。
// 純函式（檢查、一鍵帶入）＋資料庫函式（PGlite 照原樣執行 migration）＋服務層與介面接線。
import test, { after, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { seedLeague, seedPlayers } from './pglite-league-fixture.mjs'
import { dbP3, rpc, manualSettings } from './pglite-offline-draft.mjs'
import { validateRoundOrders, fillRoundOrders, sameRoundOrders } from '../src/lib/shared/draftSequence.js'
import { installFakeDb, quiet } from './fake-postgrest.mjs'

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')
const MIG = read('supabase/migrations/20270183_draft_reorder_rounds.sql')

// ── 純函式 ──
const A = ['a', 'b', 'c', 'd']
test('validateRoundOrders：輪數、每輪人數、每輪每位玩家剛好一次', () => {
  const ok = [A, [...A].reverse(), A]
  assert.equal(validateRoundOrders({ roundOrders: ok, members: A, rounds: 3 }), '')
  assert.match(validateRoundOrders({ roundOrders: ok, members: A, rounds: 4 }), /輪數不正確/)
  assert.match(validateRoundOrders({ roundOrders: [A, ['a', 'b', 'c']], members: A, rounds: 2 }), /第 2 輪的人數不正確/)
  assert.match(validateRoundOrders({ roundOrders: [A, ['a', 'a', 'c', 'd']], members: A, rounds: 2 }), /第 2 輪必須是每位玩家剛好一次/)
  assert.match(validateRoundOrders({ roundOrders: [A, ['a', 'b', 'c', 'x']], members: A, rounds: 2 }), /第 2 輪/)
  assert.ok(validateRoundOrders({ roundOrders: 'x', members: A, rounds: 2 }))
})

test('fillRoundOrders：以第 1 輪為基準帶入S型（偶數輪反序）或順序（每輪同一順序）；每輪每位玩家剛好一次', () => {
  const first = ['c', 'a', 'd', 'b']
  const snake = fillRoundOrders({ type: 'snake', firstRound: first, rounds: 4 })
  assert.deepEqual(snake, [first, [...first].reverse(), first, [...first].reverse()])
  const linear = fillRoundOrders({ type: 'linear', firstRound: first, rounds: 3 })
  assert.deepEqual(linear, [first, first, first])
  assert.equal(validateRoundOrders({ roundOrders: snake, members: A, rounds: 4 }), '')
  assert.throws(() => fillRoundOrders({ type: 'commissioner', firstRound: first, rounds: 2 }), RangeError)
  assert.equal(sameRoundOrders(snake, fillRoundOrders({ type: 'snake', firstRound: first, rounds: 4 })), true)
  assert.equal(sameRoundOrders(snake, linear), false)
})

// ── 資料庫函式（PGlite）──
const ROUNDS = 3
const TEAMS = 4
async function commissionerLeague(db, { type = 'commissioner', init = true } = {}) {
  const l = await seedLeague(db, { teams: TEAMS, weeks: 3, settings: manualSettings({ draft_type: 'Live Draft', live_draft_time: new Date(Date.now() + 3 * 3600_000).toISOString(), live_draft_pick_time: '1 Minute', draft_order_type: type }) })
  if (init) await rpc(db, 'select public.draft_init($1, $2, $3::uuid[], null) r', [l.leagueId, ROUNDS, l.members])
  return l
}
const roundsOf = async (db, id) => {
  const rows = (await db.query('select round_number, manager_id from draft_picks where league_id = $1 order by pick_number', [id])).rows
  return [1, 2, 3].map((r) => rows.filter((x) => x.round_number === r).map((x) => x.manager_id))
}
const call = (db, id, rounds) => rpc(db, 'select public.draft_reorder_rounds($1, $2::jsonb) r', [id, JSON.stringify(rounds)])

test('資料庫：盟主決定可以每一輪自訂（第 1、2、3 輪各不相同），儲存後籤表照排、每輪每隊恰好一次、盟主已排', async () => {
  const db = await dbP3(); await db.exec(MIG)
  const l = await commissionerLeague(db)
  const [m1, m2, m3, m4] = l.members
  const custom = [[m3, m1, m4, m2], [m3, m1, m4, m2], [m2, m4, m1, m3]] // 第 2 輪不是第 1 輪的反序：自訂
  const r = await call(db, l.leagueId, custom)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.changed, true); assert.equal(r.rounds, ROUNDS); assert.equal(r.teams, TEAMS)
  assert.deepEqual(await roundsOf(db, l.leagueId), custom)
  const picks = (await db.query('select manager_id, count(*)::int n from draft_picks where league_id = $1 group by manager_id', [l.leagueId])).rows
  assert.ok(picks.every((p) => p.n === ROUNDS), '每隊人數相同')
  assert.ok((await db.query('select draft_order_decided_at from league_settings where league_id = $1', [l.leagueId])).rows[0].draft_order_decided_at, '盟主已排')
  // 同一份再存一次：沒有改變，但仍算「已排」
  const again = await call(db, l.leagueId, custom)
  assert.equal(again.ok, true); assert.equal(again.changed, false); assert.equal(again.changed_picks, 0)
  await db.close()
})

test('資料庫：自訂每一輪後，整場即時選秀照排好的順序進行並正常完成（每隊人數相同、沒有重複球員、進入 post-draft & pre-season）', async () => {
  const db = await dbP3(); await db.exec(MIG)
  const P = await seedPlayers(db, 16, { foreigners: 4, unavailable: 2 })
  const l = await commissionerLeague(db)
  const [m1, m2, m3, m4] = l.members
  const custom = [[m2, m4, m1, m3], [m2, m4, m1, m3], [m3, m1, m4, m2]] // 第 1、2 輪同一順序、第 3 輪另排：不是S型也不是單純的順序
  assert.equal((await call(db, l.leagueId, custom)).ok, true)
  const idx = new Map(l.members.map((m, i) => [m, i])); const used = new Map(l.members.map((m) => [m, 0]))
  const order = []
  for (;;) {
    const cur = (await db.query('select manager_id from draft_picks where league_id = $1 and player_id is null order by pick_number limit 1', [l.leagueId])).rows[0]
    if (!cur) break
    const k = used.get(cur.manager_id); used.set(cur.manager_id, k + 1)
    const i = idx.get(cur.manager_id)
    const r = await rpc(db, 'select public.draft_make_pick($1, $2, $3) r', [l.leagueId, cur.manager_id, [P[i], P[4 + 2 * i], P[5 + 2 * i]][k]])
    assert.equal(r.ok, true, JSON.stringify(r))
    order.push(cur.manager_id)
  }
  assert.deepEqual(order, custom.flat(), '實際輪到的順序＝盟主排的順序')
  const fin = await rpc(db, 'select public.finish_draft_for_league($1) r', [l.leagueId])
  assert.equal(fin.ok ?? true, true, JSON.stringify(fin))
  assert.equal((await db.query('select status::text s from league_statuses where league_id = $1', [l.leagueId])).rows[0].s, 'post-draft & pre-season')
  const own = (await db.query(`select manager_id, count(*)::int n from league_player_ownership where league_id = $1 and status = 'On Team' group by manager_id`, [l.leagueId])).rows
  assert.equal(own.length, TEAMS); assert.ok(own.every((o) => o.n === ROUNDS))
  await db.close()
})

test('資料庫：拒絕——不是盟主決定、輪數錯、某一輪缺人／重複／有外人／格式錯；拒絕時籤表不變、不算已排', async () => {
  const db = await dbP3(); await db.exec(MIG)
  const snake = await commissionerLeague(db, { type: 'snake' })
  const r0 = await call(db, snake.leagueId, [snake.members, snake.members, snake.members])
  assert.equal(r0.ok, false); assert.equal(r0.code, 'NOT_COMMISSIONER')

  const l = await commissionerLeague(db)
  const before = await roundsOf(db, l.leagueId)
  const [a, b, c, d] = l.members
  const stranger = '00000000-0000-4000-8000-00000000ffff'
  const cases = [
    [[a, b, c, d], [d, c, b, a]], // 輪數不對（2 輪）
    [[a, b, c, d], [d, c, b, a], [a, b, c]], // 第 3 輪缺人
    [[a, b, c, d], [a, a, c, d], [a, b, c, d]], // 第 2 輪重複
    [[a, b, c, d], [a, b, c, stranger], [a, b, c, d]], // 第 2 輪有外人
    [[a, b, c, d], 'x', [a, b, c, d]], // 格式錯
    [[a, b, c, d], [a, b, c, 'not-a-uuid'], [a, b, c, d]], // 不是 uuid
  ]
  for (const bad of cases) {
    const r = await call(db, l.leagueId, bad)
    assert.equal(r.ok, false, JSON.stringify(bad))
    assert.equal(r.status, 400)
  }
  assert.equal((await call(db, l.leagueId, [])).ok, false)
  assert.deepEqual(await roundsOf(db, l.leagueId), before, '被拒絕時籤表不變')
  assert.equal((await db.query('select draft_order_decided_at from league_settings where league_id = $1', [l.leagueId])).rows[0].draft_order_decided_at, null)
  await db.close()
})

test('資料庫：已經有人選走、或不是選秀前，都不能再調整', async () => {
  const db = await dbP3(); await db.exec(MIG)
  const l = await commissionerLeague(db)
  const some = [l.members, [...l.members].reverse(), l.members]
  const P = await seedPlayers(db, 4)
  await db.query('update draft_picks set player_id = $2 where league_id = $1 and pick_number = 1', [l.leagueId, P[0]])
  assert.equal((await call(db, l.leagueId, some)).code, 'DRAFT_STARTED')
  await db.query('update draft_picks set player_id = null where league_id = $1', [l.leagueId])
  await db.query(`update league_statuses set status = 'drafting now' where league_id = $1`, [l.leagueId])
  assert.equal((await call(db, l.leagueId, some)).code, 'NOT_PRE_DRAFT')
  const none = await commissionerLeague(db, { init: false })
  assert.equal((await call(db, none.leagueId, some)).code, 'NO_ORDER')
  await db.close()
})

test('migration：只新增 draft_reorder_rounds、只有 service_role、用與選秀引擎同一把鎖、有還原檔與登記', () => {
  assert.match(MIG, /create or replace function public\.draft_reorder_rounds\(p_league_id uuid, p_rounds jsonb\)/)
  assert.match(MIG, /pg_advisory_xact_lock\(hashtextextended\('draft_tick:' \|\| p_league_id::text, 0\)\)/)
  assert.match(MIG, /revoke all on function public\.draft_reorder_rounds\(uuid, jsonb\) from public, anon, authenticated/)
  assert.match(MIG, /grant execute on function public\.draft_reorder_rounds\(uuid, jsonb\) to service_role/)
  assert.doesNotMatch(MIG, /create or replace function public\.draft_reorder\(/, '不改既有函式')
  assert.match(MIG, /insert into public\.schema_migrations \(version\) values \('20270183_draft_reorder_rounds'\)/)
  assert.match(read('supabase/rollbacks/rollback_draft_reorder_rounds.sql'), /drop function if exists public\.draft_reorder_rounds\(uuid, jsonb\)/)
})

// ── 服務層 ──
const db2 = installFakeDb()
after(() => db2.restore())
const { reorderDraft } = await import('../src/lib/server/domains/draft/index.js')
const L = '00000000-0000-4000-8000-0000000000aa'
const M = Array.from({ length: 4 }, (_, i) => `00000000-0000-4000-8000-00000000000${i + 1}`)
let notes
beforeEach(() => {
  notes = []
  db2.calls.length = 0
  db2.tables = {
    league_members: M.map((id, i) => ({ league_id: L, manager_id: id, nickname: `隊${i + 1}` })),
    league_settings: [{ league_id: L, league_name: '測試聯盟' }],
  }
  db2.rpc = { notify_one: (b) => { notes.push(b); return null } }
})
const rounds3 = [M, [...M].reverse(), M]
const run = (fn) => quiet(fn)

test('服務：rounds 走 draft_reorder_rounds（不走 draft_reorder）、有改變才通知其他成員、沒改變不通知', async () => {
  let got
  db2.rpc.draft_reorder_rounds = (b) => { got = b; return { ok: true, teams: 4, rounds: 3, updated: 12, changed: true, changed_picks: 5, saved_at: '2027-01-01T00:00:00Z' } }
  db2.rpc.draft_reorder = () => { throw new Error('不該呼叫 draft_reorder') }
  const out = await run(() => reorderDraft(L, M[0], { rounds: rounds3 }))
  assert.deepEqual(got.p_rounds, rounds3)
  assert.equal(out.notified, 3, '通知其他 3 位成員，不通知自己')
  notes.length = 0
  db2.rpc.draft_reorder_rounds = () => ({ ok: true, teams: 4, rounds: 3, updated: 12, changed: false, changed_picks: 0, saved_at: 'x' })
  const same = await run(() => reorderDraft(L, M[0], { rounds: rounds3 }))
  assert.equal(same.unchanged, true); assert.equal(notes.length, 0)
})

test('服務：資料庫拒絕時丟出狀態碼與 code；函式不存在（migration 沒套）回 503 ROUNDS_UNAVAILABLE；格式不對回 400', async () => {
  db2.rpc.draft_reorder_rounds = () => ({ ok: false, status: 400, error: '只有「盟主決定」的聯盟可以自訂每一輪的順序', code: 'NOT_COMMISSIONER' })
  await assert.rejects(run(() => reorderDraft(L, M[0], { rounds: rounds3 })), (e) => e.status === 400 && e.extra?.code === 'NOT_COMMISSIONER')
  assert.equal(notes.length, 0)
  // 函式不存在（PostgREST PGRST202）：網站給「還沒啟用」的提示，不是 500
  db2.rpc.draft_reorder_rounds = () => ({ __error: { code: 'PGRST202', message: 'Could not find the function public.draft_reorder_rounds(p_league_id, p_rounds) in the schema cache' }, status: 404 })
  await assert.rejects(run(() => reorderDraft(L, M[0], { rounds: rounds3 })), (e) => e.status === 503 && e.extra?.code === 'ROUNDS_UNAVAILABLE')
  assert.equal(notes.length, 0)
  for (const bad of [[], 'x', [['x']], [M, 5], Array.from({ length: 101 }, () => M)]) {
    await assert.rejects(run(() => reorderDraft(L, M[0], { rounds: bad })), (e) => e.status === 400, JSON.stringify(bad)?.slice(0, 30))
  }
})

// ── 介面 ──
test('介面：編輯器只在盟主決定顯示每輪切換與「帶入S型／帶入順序」；客戶端與 route 會帶 rounds；設定頁把每一輪傳進去', () => {
  const editor = read('src/components/league/DraftOrderEditor.js')
  for (const id of ['draft-order-fill-snake', 'draft-order-fill-linear', 'draft-order-round-tabs']) assert.ok(editor.includes(id), id)
  assert.match(editor, /perRound = type === 'commissioner'/)
  assert.match(editor, /perRound \? \{ rounds: roundList \}/)
  assert.match(read('src/lib/client/api/draft.js'), /body: \{ managerId, managerOrder, rounds \}/)
  assert.match(read('src/app/league/[leagueId]/league_settings/page.js'), /rounds=\{roundOrders\}/)
})
