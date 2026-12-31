// #503／#511 手動登錄選秀 P2（migration 20270178）：解除鎖定、即時選秀專用路徑的防線、固定取鎖順序、設定觸發器。
// 在 PGlite 上照原樣執行 migration 檔（含還原檔），用舊定義與新定義對照，確認即時選秀的行為不變。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshLeagueDb, readRepo, markApplied, seedLeague, seedPlayers, seedPicks, uuid } from './pglite-league-fixture.mjs'

const MIG_PATH = 'supabase/migrations/20270178_manual_draft_settings.sql'
const MIG = readRepo(MIG_PATH)
const ROLLBACK = readRepo('supabase/rollbacks/rollback_manual_draft_settings.sql')
const PREREQS = ['20270177_finish_draft_function', '20270176_auto_generate_clear_stale_waiver', '20270173_draft_reorder_changed']

/** 取出某個 migration 檔裡的函式定義（從 create or replace 到結尾的 $$; 或 END;$function$;） */
function extractFn(text, name) {
  const m = new RegExp(`create or replace function public\\.${name}\\(`, 'i').exec(text)
  assert.ok(m, `找不到 ${name}`)
  const rest = text.slice(m.index)
  const e = /^(\$\$;|END;\$function\$;)$/m.exec(rest)
  return rest.slice(0, e.index + e[0].length)
}
const fromFile = (f, name) => extractFn(readRepo(`supabase/migrations/${f}`), name)
/** 拿掉 s 裡剛好出現一次的 a */
function removeOnce(s, a) {
  const i = s.indexOf(a)
  assert.ok(i >= 0 && s.indexOf(a, i + 1) < 0, `應該剛好出現一次：${a.slice(0, 60)}`)
  return s.slice(0, i) + s.slice(i + a.length)
}
const stripComments = (sql) => sql.replace(/--[^\n]*/g, '')

const OLD = {
  duration: fromFile('20261118_draft_realtime_and_autopick.sql', 'draft_pick_duration_seconds'),
  init: fromFile('20270172_draft_order_types.sql', 'draft_init'),
  reorder: fromFile('20270173_draft_reorder_changed.sql', 'draft_reorder'),
  makePick: fromFile('20270126_draft_functions.sql', 'draft_make_pick'),
  tick: fromFile('20261120_draft_autopick_unconditional.sql', 'draft_tick_league'),
  auto: fromFile('20270176_auto_generate_clear_stale_waiver.sql', 'auto_generate_draft_picks'),
}
// 套用 20270178 之前的資料庫：舊定義
const BEFORE = Object.values(OLD).map((sql) => ({ sql }))

async function dbBefore() {
  const db = await freshLeagueDb(BEFORE)
  await markApplied(db, ...PREREQS)
  return db
}
async function dbAfter() {
  const db = await dbBefore()
  await db.exec(MIG)
  return db
}
const call = async (db, sql, params = []) => (await db.query(sql, params)).rows[0]?.r
const liveSettings = (extra = {}) => ({ draft_type: 'Live Draft', live_draft_time: new Date(Date.now() + 3 * 3600_000).toISOString(), live_draft_pick_time: '1 Minute', ...extra })
const picksOf = async (db, leagueId) => (await db.query('select round_number, pick_number, manager_id, player_id, deadline, is_auto_picked from draft_picks where league_id = $1 order by pick_number', [leagueId])).rows

// ── 靜態：除了刻意的修改，其餘與舊定義逐字相同 ──

test('draft_make_pick、draft_tick_league、draft_reorder 與舊定義逐字相同，只多防線或取鎖', () => {
  const makePick = removeOnce(extractFn(MIG, 'draft_make_pick'),
    `  -- 手動登錄聯盟沒有選秀室，不能從這裡選人（#503 P2，20270178）
  if exists (select 1 from league_settings where league_id = p_league_id and draft_type = 'Manual Entry') then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '手動登錄聯盟沒有線上選秀，不能在選秀室選人', 'code', 'MANUAL_ENTRY_LEAGUE');
  end if;
`)
  assert.equal(makePick, OLD.makePick)
  const tick = removeOnce(extractFn(MIG, 'draft_tick_league'),
    `  -- 手動登錄聯盟不跑自動選秀（現在靠 live_draft_time 為 NULL 自然略過；這是第二道防線，#503 P2，20270178）
  if exists (select 1 from public.league_settings where league_id = p_league_id and draft_type = 'Manual Entry') then
    return 'manual_entry';
  end if;
`)
  assert.equal(tick, OLD.tick)
  const reorder = removeOnce(removeOnce(extractFn(MIG, 'draft_reorder'),
    '  -- 取鎖順序固定為 league_join → draft_tick（與 draft_init、unfinalize_league_teams 相同，#503 P2，20270178）\n'),
  "  perform pg_advisory_xact_lock(hashtextextended('league_join:' || p_league_id::text, 0));\n")
  assert.equal(reorder, OLD.reorder)
})

test('auto_generate_draft_picks 以 20270176 為基底（保留 4a-0），只多手動登錄排除、排序與逐聯盟取鎖重查', () => {
  const now = extractFn(MIG, 'auto_generate_draft_picks')
  assert.match(now, /DELETE FROM waiver_priority WHERE league_id = target_league\.league_id;/)
  let back = removeOnce(now, `          -- 手動登錄聯盟不自動產生籤表（#503 P2，20270178；決定 5.6）
          AND ls.draft_type IS DISTINCT FROM 'Manual Entry'
`)
  const lockStart = back.indexOf('        -- 依 league_id 固定順序逐聯盟取鎖')
  const lockEnd = back.indexOf('        END IF;\n\n', lockStart) + '        END IF;\n\n'.length
  const inserted = back.slice(lockStart, lockEnd)
  back = back.slice(0, lockStart) + back.slice(lockEnd)
  // 插入段從 ORDER BY 前的註解起，含原本的「    LOOP」那一行；拿掉後與舊定義拿掉那一行相同
  assert.equal(back, removeOnce(OLD.auto, '    LOOP\n'))
  assert.match(inserted, /ORDER BY ls\.league_id\n    LOOP\n/)
  const join = inserted.indexOf("'league_join:'"), tick = inserted.indexOf("'draft_tick:'")
  assert.ok(join > 0 && tick > join, '先取 league_join 再取 draft_tick')
  assert.match(inserted, /IF NOT FOUND THEN\n            CONTINUE;/)
  assert.ok(inserted.indexOf('NOT EXISTS') > tick, '鎖內重查「還沒有籤表」')
  assert.ok(inserted.indexOf('league_finalized_status') > tick, '鎖內重查「已鎖定」')
  assert.ok(inserted.indexOf("AND ls.draft_type IS DISTINCT FROM 'Manual Entry'") > tick, '鎖內重查「不是手動登錄」（鎖定前讀到的清單可能剛被改設定）')
  assert.ok(inserted.indexOf('ls.live_draft_time > NOW()') > tick, '鎖內重查時間條件')
})

test('_draft_build_picks 的序列檢查與寫入與 20270172 的 draft_init 逐字相同', () => {
  const build = extractFn(MIG, '_draft_build_picks')
  const oldBody = OLD.init.slice(OLD.init.indexOf('  if p_pick_sequence is null then'), OLD.init.indexOf("  update league_statuses set status = 'pre-draft'"))
  assert.ok(build.includes(oldBody), '寫入籤表的整段沒有改')
  assert.match(MIG, /revoke all on function public\._draft_build_picks\(uuid, int, uuid\[\], uuid\[\]\) from public, anon, authenticated, service_role;/)
  assert.doesNotMatch(MIG, /grant execute on function public\._draft_build_picks/)
})

test('取鎖順序：沒有任何函式先取 draft_tick 再取 league_join', () => {
  const fns = stripComments(MIG).split(/create or replace function /i).slice(1)
  let checked = 0
  for (const body of fns) {
    const join = body.search(/'league_join:'/), tick = body.search(/'draft_tick:'/)
    if (join >= 0 && tick >= 0) { assert.ok(join < tick, `league_join 要在 draft_tick 之前：${body.slice(0, 60)}`); checked++ }
  }
  assert.ok(checked >= 3, 'draft_init、draft_reorder、auto_generate_draft_picks 都取兩把鎖')
})

test('migration 與還原檔：不用 cascade、有前置檢查、登記版本、重新載入 schema', () => {
  assert.doesNotMatch(stripComments(MIG), /cascade/i)
  assert.doesNotMatch(stripComments(ROLLBACK), /cascade/i)
  assert.match(MIG, /raise exception '請先套用 20270177_finish_draft_function\.sql'/)
  assert.match(MIG, /values \('20270178_manual_draft_settings'\)/)
  assert.match(MIG, /notify pgrst, 'reload schema';/)
  assert.match(ROLLBACK, /delete from public\.schema_migrations where version = '20270178_manual_draft_settings'/)
  // 還原檔裡的函式與舊定義逐字相同
  assert.equal(extractFn(ROLLBACK, 'draft_init'), OLD.init)
  assert.equal(extractFn(ROLLBACK, 'draft_make_pick'), OLD.makePick)
  assert.equal(extractFn(ROLLBACK, 'draft_tick_league'), OLD.tick)
  assert.equal(extractFn(ROLLBACK, 'draft_reorder'), OLD.reorder)
  assert.equal(extractFn(ROLLBACK, 'auto_generate_draft_picks'), OLD.auto)
})

// ── 套用、授權、還原 ──

test('前置沒套用就報錯；可以重複套用；授權只給 service_role；還原兩次、再套用都可以', async () => {
  const bare = await freshLeagueDb(BEFORE)
  await assert.rejects(() => bare.exec(MIG), /請先套用 20270177_finish_draft_function\.sql/)
  await bare.close()

  const db = await dbBefore()
  const defsBefore = (await db.query(`select p.proname, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1`)).rows
  await db.exec(MIG)
  await db.exec(MIG)
  const priv = async (role, fn) => (await db.query(`select has_function_privilege($1, $2, 'execute') r`, [role, fn])).rows[0].r
  assert.equal(await priv('service_role', 'public.unfinalize_league_teams(uuid, uuid)'), true)
  for (const role of ['anon', 'authenticated']) {
    assert.equal(await priv(role, 'public.unfinalize_league_teams(uuid, uuid)'), false)
    assert.equal(await priv(role, 'public.draft_init(uuid, int, uuid[], uuid[])'), false)
    assert.equal(await priv(role, 'public.trg_league_settings_draft_guard()'), false)
  }
  for (const role of ['anon', 'authenticated', 'service_role']) assert.equal(await priv(role, 'public._draft_build_picks(uuid, int, uuid[], uuid[])'), false)
  assert.equal((await db.query(`select count(*)::int n from schema_migrations where version = '20270178_manual_draft_settings'`)).rows[0].n, 1)

  await db.exec(ROLLBACK)
  await db.exec(ROLLBACK)
  const defsAfter = (await db.query(`select p.proname, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1`)).rows
  assert.deepEqual(defsAfter, defsBefore)
  const col = await db.query(`select 1 from information_schema.columns where table_name = 'league_settings' and column_name = 'manual_draft_deadline'`)
  assert.equal(col.rows.length, 0)
  assert.equal((await db.query(`select count(*)::int n from pg_trigger where tgname = 'league_settings_draft_guard_trg'`)).rows[0].n, 0)
  assert.equal((await db.query(`select count(*)::int n from schema_migrations where version = '20270178_manual_draft_settings'`)).rows[0].n, 0)
  await db.exec(MIG)
  assert.equal((await db.query(`select count(*)::int n from schema_migrations where version = '20270178_manual_draft_settings'`)).rows[0].n, 1)
  await db.close()
})

test('draft_type 約束：既有資料有其他值就不套用並說明；套用後只接受 null、Live Draft、Manual Entry', async () => {
  const db = await dbBefore()
  await seedLeague(db, { settings: { draft_type: 'Offline' } })
  await assert.rejects(() => db.exec(MIG), /有 1 個聯盟的 draft_type 不是 Live Draft／Manual Entry/)
  await db.query(`update league_settings set draft_type = 'Live Draft'`)
  await db.exec(MIG)
  await seedLeague(db, { settings: { draft_type: 'Manual Entry' } })
  await seedLeague(db, { settings: {} })
  await assert.rejects(() => seedLeague(db, { settings: { draft_type: 'Offline' } }), /league_settings_draft_type_check/)
  await db.query(`update league_settings set manual_draft_deadline = '2027-03-20T15:59:00Z'`)
  await db.close()
})

// ── 解除鎖定 ──

test('unfinalize_league_teams：沒有籤表才解除；已有籤表回 409 且保留鎖定；不是選秀前回 400；找不到聯盟回 404', async () => {
  const db = await dbAfter()
  const a = await seedLeague(db, { settings: liveSettings() })
  assert.deepEqual(await call(db, 'select public.unfinalize_league_teams($1, $2) r', [a.leagueId, a.commissioner]), { ok: true, alreadyUnfinalized: false })
  assert.equal((await db.query('select count(*)::int n from league_finalized_status where league_id = $1', [a.leagueId])).rows[0].n, 0)
  assert.deepEqual(await call(db, 'select public.unfinalize_league_teams($1, $2) r', [a.leagueId, a.commissioner]), { ok: true, alreadyUnfinalized: true })

  const b = await seedLeague(db, { settings: liveSettings() })
  await seedPicks(db, b.leagueId, b.members, 2)
  const r = await call(db, 'select public.unfinalize_league_teams($1, $2) r', [b.leagueId, b.commissioner])
  assert.equal(r.ok, false); assert.equal(r.status, 409); assert.equal(r.code, 'DRAFT_EXISTS')
  assert.equal((await db.query('select count(*)::int n from league_finalized_status where league_id = $1', [b.leagueId])).rows[0].n, 1)

  const c = await seedLeague(db, { status: 'drafting now', settings: liveSettings() })
  assert.equal((await call(db, 'select public.unfinalize_league_teams($1, $2) r', [c.leagueId, c.commissioner])).status, 400)
  assert.equal((await call(db, 'select public.unfinalize_league_teams($1, $2) r', [await uuid(db), c.commissioner])).status, 404)
  await db.close()
})

// ── draft_init ──

test('draft_init：手動登錄聯盟回 409、沒鎖定回 400（鎖內重查），兩者都不寫籤表', async () => {
  const db = await dbAfter()
  const m = await seedLeague(db, { settings: { draft_type: 'Manual Entry' } })
  const r1 = await call(db, 'select public.draft_init($1, 3, $2::uuid[]) r', [m.leagueId, m.members])
  assert.equal(r1.code, 'MANUAL_ENTRY_LEAGUE'); assert.equal(r1.status, 409)
  const n = await seedLeague(db, { finalized: false, settings: liveSettings() })
  const r2 = await call(db, 'select public.draft_init($1, 3, $2::uuid[]) r', [n.leagueId, n.members])
  assert.equal(r2.code, 'NOT_FINALIZED'); assert.equal(r2.status, 400)
  assert.equal((await db.query('select count(*)::int n from draft_picks')).rows[0].n, 0)
  await db.close()
})

test('draft_init：即時選秀聯盟的結果與舊定義相同（S型、整份序列、各種錯誤）', async () => {
  const cases = [
    { name: 'S型', args: (m) => [3, m, null] },
    { name: '整份序列（順序）', args: (m) => [2, m, [...m, ...m]] },
    { name: '序列長度不對', args: (m) => [2, m, [...m]] },
    { name: '序列成員不對', args: (m) => [1, [...m.slice(1), m[1]], [...m.slice(1), m[1]]] },
    { name: '某一輪重複', args: (m) => [2, m, [...m, m[0], m[0], m[2], m[3]]] },
    { name: '輪數不合法', args: (m) => [0, m, null] },
    { name: '已經有籤表', args: (m) => [3, m, null], before: async (db, l) => seedPicks(db, l.leagueId, l.members, 1) },
  ]
  for (const c of cases) {
    const out = []
    for (const make of [dbBefore, dbAfter]) {
      const db = await make()
      const l = await seedLeague(db, { settings: liveSettings({ live_draft_time: '2027-03-01T04:00:00Z' }) })
      // 兩個資料庫用同一組成員編號，結果才能逐欄比較
      const ids = ['00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000004']
      for (const [i, m] of l.members.entries()) await db.query('update league_members set manager_id = $1 where league_id = $2 and manager_id = $3', [ids[i], l.leagueId, m])
      l.members = ids
      await db.query(`update league_settings set draft_order_decided_at = '2027-01-01T00:00:00Z' where league_id = $1`, [l.leagueId])
      if (c.before) await c.before(db, l)
      const [rounds, order, seq] = c.args(l.members)
      const r = await call(db, 'select public.draft_init($1, $2, $3::uuid[], $4::uuid[]) r', [l.leagueId, rounds, order, seq])
      const st = (await db.query('select ls.status::text, s.draft_order_decided_at from league_statuses ls join league_settings s using (league_id) where league_id = $1', [l.leagueId])).rows[0]
      out.push({ r, st, picks: await picksOf(db, l.leagueId) })
      await db.close()
    }
    assert.deepEqual(out[1], out[0], c.name)
  }
})

// ── draft_make_pick ──

test('draft_make_pick：手動登錄聯盟回 409 且不寫入；即時選秀與舊定義相同', async () => {
  const db = await dbAfter()
  const players = await seedPlayers(db, 4)
  const m = await seedLeague(db, { settings: { draft_type: 'Manual Entry' } })
  await seedPicks(db, m.leagueId, m.members, 1)
  const r = await call(db, 'select public.draft_make_pick($1, $2, $3) r', [m.leagueId, m.members[0], players[0]])
  assert.equal(r.code, 'MANUAL_ENTRY_LEAGUE'); assert.equal(r.status, 409)
  assert.equal((await db.query('select count(*)::int n from draft_picks where league_id = $1 and player_id is not null', [m.leagueId])).rows[0].n, 0)
  await db.close()

  const out = []
  for (const make of [dbBefore, dbAfter]) {
    const d = await make()
    const ps = await seedPlayers(d, 4, { foreigners: 2 })
    const l = await seedLeague(d, { settings: liveSettings({ foreigner_active_limit: 1 }) })
    await seedPicks(d, l.leagueId, l.members, 2)
    const results = []
    results.push(await call(d, 'select public.draft_make_pick($1, $2, $3) r', [l.leagueId, l.members[1], ps[0]])) // 還沒輪到
    results.push(await call(d, 'select public.draft_make_pick($1, $2, $3) r', [l.leagueId, l.members[0], ps[0]]))
    results.push(await call(d, 'select public.draft_make_pick($1, $2, $3) r', [l.leagueId, l.members[1], ps[0]])) // 已被選走
    const picks = (await d.query('select pick_number, player_id is not null as taken, deadline is not null as has_deadline from draft_picks where league_id = $1 order by pick_number', [l.leagueId])).rows
    out.push({ results: results.map(({ pick_id, ...rest }) => rest), picks })
    await d.close()
  }
  assert.deepEqual(out[1], out[0])
})

// ── draft_tick_league ──

test('draft_tick_league：手動登錄聯盟回 manual_entry；即時選秀照舊（沒有籤表回 no_picks、還沒開始回 not_started）', async () => {
  const db = await dbAfter()
  const m = await seedLeague(db, { settings: { draft_type: 'Manual Entry' } })
  await seedPicks(db, m.leagueId, m.members, 1)
  assert.equal(await call(db, 'select public.draft_tick_league($1) r', [m.leagueId]), 'manual_entry')
  const l = await seedLeague(db, { settings: liveSettings() })
  assert.equal(await call(db, 'select public.draft_tick_league($1) r', [l.leagueId]), 'no_picks')
  await seedPicks(db, l.leagueId, l.members, 1)
  assert.equal(await call(db, 'select public.draft_tick_league($1) r', [l.leagueId]), 'not_started')
  await db.close()
})

// ── draft_reorder ──

test('draft_reorder：結果與舊定義相同（成功、成員不符、已有人選）', async () => {
  const out = []
  for (const make of [dbBefore, dbAfter]) {
    const db = await make()
    const ps = await seedPlayers(db, 1)
    const l = await seedLeague(db, { settings: liveSettings({ draft_order_type: 'linear' }) })
    await seedPicks(db, l.leagueId, l.members, 2)
    const rev = [...l.members].reverse()
    const r1 = await call(db, 'select public.draft_reorder($1, $2::uuid[]) r', [l.leagueId, rev])
    const r2 = await call(db, 'select public.draft_reorder($1, $2::uuid[]) r', [l.leagueId, rev.slice(1)])
    const order = (await db.query('select array_agg(manager_id order by pick_number) a from draft_picks where league_id = $1', [l.leagueId])).rows[0].a
    await db.query('update draft_picks set player_id = $1 where league_id = $2 and pick_number = 1', [ps[0], l.leagueId])
    const r3 = await call(db, 'select public.draft_reorder($1, $2::uuid[]) r', [l.leagueId, l.members])
    const norm = (x) => { const { saved_at, previous_first_round, ...rest } = x; return { ...rest, hasSaved: !!saved_at, prevIsMembersPerm: Array.isArray(previous_first_round) } }
    out.push({ r1: norm(r1), r2, r3, order: order.map((id) => l.members.indexOf(id)) })
    await db.close()
  }
  assert.deepEqual(out[1], out[0])
})

// ── auto_generate_draft_picks ──

test('auto_generate_draft_picks：不處理手動登錄聯盟；即時選秀聯盟的結果與舊定義相同（固定亂數種子）', async () => {
  // 舊定義跑兩個即時選秀聯盟；新定義跑同樣兩個再加一個手動登錄聯盟（放在中間）。
  // 新定義不會碰手動登錄聯盟（也不會為它取亂數），所以兩個即時選秀聯盟的籤表與 Waiver 應該逐筆相同。
  const fixed = ['10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', '30000000-0000-4000-8000-000000000003']
  const specs = [
    { id: fixed[0], settings: liveSettings() },
    { id: fixed[1], settings: { draft_type: 'Manual Entry', live_draft_time: new Date(Date.now() + 3600_000).toISOString() }, manual: true },
    { id: fixed[2], settings: liveSettings({ draft_order_type: 'linear' }) },
  ]
  const out = []
  for (const [make, withManual] of [[dbBefore, false], [dbAfter, true]]) {
    const db = await make()
    const leagues = []
    for (const spec of specs) {
      if (spec.manual && !withManual) continue
      const l = await seedLeague(db, { settings: spec.settings })
      for (const t of ['league_settings', 'league_statuses', 'league_members', 'league_finalized_status']) await db.query(`update ${t} set league_id = $1 where league_id = $2`, [spec.id, l.leagueId])
      leagues.push({ ...l, leagueId: spec.id, manual: !!spec.manual })
    }
    await db.query('select setseed(0.42)')
    await db.query('select public.auto_generate_draft_picks()')
    const res = {}
    for (const l of leagues) {
      const picks = (await db.query('select round_number, pick_number, manager_id from draft_picks where league_id = $1 order by pick_number', [l.leagueId])).rows
      const waiver = (await db.query('select manager_id, rank from waiver_priority where league_id = $1 order by rank', [l.leagueId])).rows
      const status = (await db.query('select status::text from league_statuses where league_id = $1', [l.leagueId])).rows[0].status
      res[l.leagueId] = { status, picks: picks.map((p) => ({ ...p, manager_id: l.members.indexOf(p.manager_id) })), waiver: waiver.map((w) => ({ ...w, manager_id: l.members.indexOf(w.manager_id) })) }
    }
    out.push(res)
    await db.close()
  }
  assert.deepEqual(out[1][fixed[1]], { status: 'pre-draft', picks: [], waiver: [] })
  assert.ok(out[0][fixed[0]].picks.length > 0 && out[0][fixed[2]].picks.length > 0)
  assert.deepEqual(out[1][fixed[0]], out[0][fixed[0]])
  assert.deepEqual(out[1][fixed[2]], out[0][fixed[2]])
})

test('auto_generate_draft_picks（舊定義）確實會替「有選秀時間的手動登錄聯盟」產生籤表——新定義的排除是有作用的', async () => {
  const db = await dbBefore()
  const l = await seedLeague(db, { settings: { draft_type: 'Manual Entry', live_draft_time: new Date(Date.now() + 3600_000).toISOString() } })
  await db.query('select public.auto_generate_draft_picks()')
  assert.ok((await picksOf(db, l.leagueId)).length > 0)
  await db.close()
})

// ── 設定觸發器 ──

test('觸發器：已有籤表時不能改 draft_type；沒有籤表、或改其他欄位、或值沒變都可以', async () => {
  const db = await dbAfter()
  const l = await seedLeague(db, { settings: liveSettings() })
  await db.query(`update league_settings set draft_type = 'Manual Entry' where league_id = $1`, [l.leagueId])
  await db.query(`update league_settings set draft_type = 'Live Draft' where league_id = $1`, [l.leagueId])
  await seedPicks(db, l.leagueId, l.members, 1)
  await assert.rejects(() => db.query(`update league_settings set draft_type = 'Manual Entry' where league_id = $1`, [l.leagueId]), /DRAFT_TYPE_LOCKED/)
  await db.query(`update league_settings set draft_type = 'Live Draft', max_teams = 8 where league_id = $1`, [l.leagueId])
  await db.query(`update league_settings set league_name = 'ZZ 改名' where league_id = $1`, [l.leagueId])
  assert.equal((await db.query('select draft_type, max_teams from league_settings where league_id = $1', [l.leagueId])).rows[0].max_teams, 8)
  await db.close()
})
