// #503／#511 手動登錄選秀 P3（migration 20270179、20270180）：資料表、開始／儲存／送出／放棄、R0 檢查、送出寫籤表與完成選秀、
// 解除鎖定與設定觸發器、隊伍移轉的鎖內檢查、還原檔。PGlite 上照原樣執行 migration 檔。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seedLeague, seedPlayers, uuid } from './pglite-league-fixture.mjs'
import { dbBeforeP3, dbP3, rpc, manualSettings, extractFn, fromFile, MIG_TABLES, MIG_FUNCS, RB_TABLES, RB_FUNCS } from './pglite-offline-draft.mjs'

const stripComments = (sql) => sql.replace(/--[^\n]*/g, '')
function removeOnce(s, a) {
  const i = s.indexOf(a)
  assert.ok(i >= 0 && s.indexOf(a, i + 1) < 0, `應該剛好出現一次：${a.slice(0, 60)}`)
  return s.slice(0, i) + s.slice(i + a.length)
}

/** 手動登錄聯盟＋16 位球員（P0～P3 外籍、P14／P15 不可選），回傳開始登錄後的狀態 */
async function setup(db, { start = true, settings = {}, teams = 4 } = {}) {
  const P = await seedPlayers(db, 16, { foreigners: 4, unavailable: 2 })
  const l = await seedLeague(db, { teams, weeks: 3, settings: manualSettings(settings) })
  let draft = null
  if (start) draft = await rpc(db, 'select public.offline_draft_start($1, $2, $3::uuid[]) r', [l.leagueId, l.commissioner, l.members])
  return { ...l, P, draft }
}
const fullEntries = (l) => l.members.flatMap((m, i) => [l.P[i], l.P[4 + 2 * i], l.P[5 + 2 * i]].map((playerId, s) => ({ managerId: m, slot: s + 1, playerId })))
const save = (db, l, rev, entries, draftId = l.draft.draftId) => rpc(db, 'select public.offline_draft_save($1, $2, $3, $4, $5::jsonb) r', [l.leagueId, l.commissioner, draftId, rev, JSON.stringify(entries)])
const submit = (db, l, rev, draftId = l.draft.draftId) => rpc(db, 'select public.offline_draft_submit($1, $2, $3, $4) r', [l.leagueId, l.commissioner, draftId, rev])
const discard = (db, l, rev, draftId = l.draft.draftId) => rpc(db, 'select public.offline_draft_discard($1, $2, $3, $4) r', [l.leagueId, l.commissioner, draftId, rev])
const count = async (db, sql, p) => (await db.query(sql, p)).rows[0].n
const statusOf = async (db, leagueId) => (await db.query('select status::text s from league_statuses where league_id = $1', [leagueId])).rows[0].s

// ── 靜態 ──

test('unfinalize_league_teams 與 20270178 相同，只多草稿檢查；transfer_league_manager 與 20270127 相同，只多 league_join 與鎖內檢查', () => {
  const unf = removeOnce(extractFn(MIG_FUNCS, 'unfinalize_league_teams'), `  -- 手動登錄已開始（#503 P3，20270180）：要先放棄草稿
  if exists (select 1 from league_offline_drafts where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '已經開始登錄，請先放棄草稿再解除鎖定', 'code', 'OFFLINE_DRAFT_STARTED');
  end if;
`)
  assert.equal(unf, fromFile('20270178_manual_draft_settings.sql', 'unfinalize_league_teams'))
  const tr = extractFn(MIG_FUNCS, 'transfer_league_manager')
  const start = tr.indexOf('  -- 取鎖順序 league_transfer → league_join')
  const end = tr.indexOf('  end if;\n', tr.indexOf("'DRAFTING_NOW'")) + '  end if;\n'.length
  const inserted = tr.slice(start, end)
  assert.equal(tr.slice(0, start) + tr.slice(end), fromFile('20270127_transfer_league_manager.sql', 'transfer_league_manager'))
  assert.ok(tr.indexOf("'league_transfer:'") < tr.indexOf("'league_join:'"), '先 league_transfer 再 league_join')
  assert.match(inserted, /state = 'draft'/)
  assert.match(inserted, /status = 'drafting now'/)
  const acc = removeOnce(extractFn(MIG_FUNCS, 'accept_league_transfer_request'), `
  -- 暫時的狀態（登錄草稿進行中、選秀進行中）：請求維持等待中，狀態結束後可以再接受（#503 P3，20270180）
  if (v_res ->> 'code') in ('OFFLINE_DRAFT_STARTED', 'DRAFTING_NOW') then
    return v_res || jsonb_build_object('request_status', 'pending');
  end if;
`)
  assert.equal(acc, fromFile('20270155_league_transfer_requests.sql', 'accept_league_transfer_request'))
})

test('取鎖順序：每個登錄函式都先 league_join 再 draft_tick，然後才鎖設定列與草稿列', () => {
  for (const name of ['offline_draft_start', 'offline_draft_save', 'offline_draft_submit', 'offline_draft_discard']) {
    const body = stripComments(extractFn(MIG_FUNCS, name))
    const join = body.indexOf("'league_join:'"), tick = body.indexOf("'draft_tick:'"), settings = body.search(/from league_settings where league_id = p_league_id for update/)
    assert.ok(join > 0 && tick > join && settings > tick, name)
    const draftRow = body.search(/from league_offline_drafts where league_id = p_league_id for update/)
    if (draftRow >= 0) assert.ok(draftRow > settings, `${name}：草稿列在設定列之後`)
  }
  // 送出用 insert 寫籤表（不用 update player_id，避免觸發「輪到你選秀」通知）
  const sub = stripComments(extractFn(MIG_FUNCS, 'offline_draft_submit'))
  assert.match(sub, /delete from draft_picks where league_id = p_league_id;\n  insert into draft_picks/)
  assert.doesNotMatch(sub, /update draft_picks/)
  assert.match(sub, /perform public\.finish_draft_for_league\(p_league_id\);/)
})

test('migration 與還原檔：不用 cascade、前置檢查、登記版本', () => {
  for (const sql of [MIG_TABLES, MIG_FUNCS, RB_TABLES, RB_FUNCS]) assert.doesNotMatch(stripComments(sql).replace(/on delete cascade/g, ''), /cascade/i)
  assert.match(MIG_TABLES, /raise exception '請先套用 20270178_manual_draft_settings\.sql'/)
  assert.match(MIG_FUNCS, /raise exception '請先套用 20270179_offline_draft_tables\.sql'/)
  assert.match(MIG_TABLES, /values \('20270179_offline_draft_tables'\)/)
  assert.match(MIG_FUNCS, /values \('20270180_offline_draft_functions'\)/)
  assert.equal(extractFn(RB_FUNCS, 'transfer_league_manager'), fromFile('20270127_transfer_league_manager.sql', 'transfer_league_manager'))
  assert.equal(extractFn(RB_FUNCS, 'unfinalize_league_teams'), fromFile('20270178_manual_draft_settings.sql', 'unfinalize_league_teams'))
  assert.equal(extractFn(RB_FUNCS, 'trg_league_settings_draft_guard'), fromFile('20270178_manual_draft_settings.sql', 'trg_league_settings_draft_guard'))
  assert.equal(extractFn(RB_FUNCS, 'accept_league_transfer_request'), fromFile('20270155_league_transfer_requests.sql', 'accept_league_transfer_request'))
})

// ── 套用、權限、還原 ──

test('前置沒套用就報錯；可以重複套用；RLS 開啟、只有 service_role 能讀寫與呼叫；還原兩次、再套用都可以', async () => {
  const db = await dbBeforeP3()
  await assert.rejects(() => db.exec(MIG_FUNCS), /請先套用 20270179_offline_draft_tables\.sql/)
  const defs = async () => (await db.query(`select p.proname, pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' order by 1`)).rows
  const trig = async () => (await db.query(`select pg_get_triggerdef(oid) d from pg_trigger where tgname = 'league_settings_draft_guard_trg'`)).rows
  const before = await defs(), beforeTrig = await trig()
  for (let i = 0; i < 2; i++) { await db.exec(MIG_TABLES); await db.exec(MIG_FUNCS) }
  for (const t of ['league_offline_drafts', 'league_offline_draft_entries', 'league_offline_draft_audit']) {
    assert.equal((await db.query(`select relrowsecurity r from pg_class where relname = $1`, [t])).rows[0].r, true, t)
    assert.equal((await db.query(`select count(*)::int n from pg_policies where tablename = $1`, [t])).rows[0].n, 0, t)
    for (const role of ['anon', 'authenticated']) assert.equal((await db.query(`select has_table_privilege($1, $2, 'select') r`, [role, `public.${t}`])).rows[0].r, false, `${role} ${t}`)
    assert.equal((await db.query(`select has_table_privilege('service_role', $1, 'select') r`, [`public.${t}`])).rows[0].r, true)
  }
  const priv = async (role, fn) => (await db.query(`select has_function_privilege($1, $2, 'execute') r`, [role, fn])).rows[0].r
  for (const fn of ['offline_draft_start(uuid, uuid, uuid[], uuid[])', 'offline_draft_save(uuid, uuid, uuid, int, jsonb)', 'offline_draft_submit(uuid, uuid, uuid, int)', 'offline_draft_discard(uuid, uuid, uuid, int)']) {
    assert.equal(await priv('service_role', `public.${fn}`), true, fn)
    for (const role of ['anon', 'authenticated']) assert.equal(await priv(role, `public.${fn}`), false, `${role} ${fn}`)
  }
  for (const fn of ['_offline_draft_entries_ok(jsonb)', '_offline_draft_violations(uuid, int, jsonb, text)', '_offline_draft_entries_json(uuid)', '_offline_draft_state_error(uuid, uuid, int)']) {
    for (const role of ['anon', 'authenticated', 'service_role']) assert.equal(await priv(role, `public.${fn}`), false, `${role} ${fn}`)
  }
  for (let i = 0; i < 2; i++) { await db.exec(RB_FUNCS); await db.exec(RB_TABLES) }
  assert.deepEqual(await defs(), before)
  assert.deepEqual(await trig(), beforeTrig)
  assert.equal(await count(db, `select count(*)::int n from pg_class where relname like 'league_offline_draft%'`), 0)
  assert.equal(await count(db, `select count(*)::int n from schema_migrations where version in ('20270179_offline_draft_tables', '20270180_offline_draft_functions')`), 0)
  await db.exec(MIG_TABLES); await db.exec(MIG_FUNCS)
  assert.equal(await count(db, `select count(*)::int n from schema_migrations where version in ('20270179_offline_draft_tables', '20270180_offline_draft_functions')`), 2)
  await db.close()
})

// ── 開始登錄 ──

test('開始登錄：建空籤表（S型）、草稿列 revision 1、稽核 start；聯盟仍在選秀前、盟主已排清成 null', async () => {
  const db = await dbP3()
  await db.query(`update league_settings set draft_order_decided_at = now()`)
  const l = await setup(db)
  assert.equal(l.draft.ok, true); assert.equal(l.draft.revision, 1); assert.equal(l.draft.rounds, 3); assert.equal(l.draft.teams, 4)
  const picks = (await db.query('select round_number, pick_number, manager_id, player_id from draft_picks where league_id = $1 order by pick_number', [l.leagueId])).rows
  assert.equal(picks.length, 12)
  assert.ok(picks.every((p) => p.player_id === null))
  assert.deepEqual(picks.slice(0, 4).map((p) => p.manager_id), l.members)
  assert.deepEqual(picks.slice(4, 8).map((p) => p.manager_id), [...l.members].reverse())
  assert.equal(await statusOf(db, l.leagueId), 'pre-draft')
  assert.equal((await db.query('select draft_order_decided_at d from league_settings where league_id = $1', [l.leagueId])).rows[0].d, null)
  const row = (await db.query('select * from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0]
  assert.equal(row.draft_id, l.draft.draftId); assert.equal(row.state, 'draft'); assert.equal(row.started_by, l.commissioner)
  assert.deepEqual((await db.query('select action, revision from league_offline_draft_audit where league_id = $1', [l.leagueId])).rows, [{ action: 'start', revision: 1 }])
  await db.close()
})

test('開始登錄的檢查：不是手動登錄、沒鎖定、不在選秀前、已經開始、已有籤表、有線上選秀時間、成員不符、順位方式與序列不符', async () => {
  const db = await dbP3()
  const start = (l, order = l.members, seq = null) => rpc(db, 'select public.offline_draft_start($1, $2, $3::uuid[], $4::uuid[]) r', [l.leagueId, l.commissioner, order, seq])
  const codeOf = async (settings, opts = {}, order, seq) => {
    const l = await setup(db, { start: false, settings })
    if (opts.finalized === false) await db.query('delete from league_finalized_status where league_id = $1', [l.leagueId])
    if (opts.status) await db.query('update league_statuses set status = $2 where league_id = $1', [l.leagueId, opts.status])
    if (opts.picks) await db.query(`insert into draft_picks (league_id, round_number, pick_number, manager_id) values ($1, 1, 1, $2)`, [l.leagueId, l.members[0]])
    const r = await start(l, order?.(l) ?? l.members, seq?.(l) ?? null)
    return r.code
  }
  assert.equal(await codeOf({ draft_type: 'Live Draft' }), 'NOT_MANUAL_ENTRY')
  assert.equal(await codeOf({}, { finalized: false }), 'NOT_FINALIZED')
  assert.equal(await codeOf({}, { status: 'drafting now' }), 'NOT_PRE_DRAFT')
  assert.equal(await codeOf({}, { picks: true }), 'DRAFT_EXISTS')
  assert.equal(await codeOf({ live_draft_time: '2030-01-01T04:00:00Z' }), 'SETTINGS_INCONSISTENT')
  assert.equal(await codeOf({}, {}, (l) => l.members.slice(1)), 'MEMBERS_CHANGED')
  assert.equal(await codeOf({}, {}, (l) => [...l.members.slice(1), l.members[1]]), 'MEMBERS_CHANGED')
  assert.equal(await codeOf({ draft_order_type: 'linear' }), 'SETTINGS_CHANGED', '順序要送整份序列')
  assert.equal(await codeOf({}, {}, undefined, (l) => [...l.members, ...l.members, ...l.members]), 'SETTINGS_CHANGED', 'S型不送序列')
  assert.equal(await codeOf({ draft_order_type: 'linear' }, {}, undefined, (l) => [...l.members, ...l.members]), 'SETTINGS_CHANGED', '序列長度與人數不符')
  assert.equal(await codeOf({ roster_positions: { NA: 2 } }), 'BAD_ROUNDS')
  // 已經開始過
  const l = await setup(db)
  assert.equal((await start(l)).code, 'OFFLINE_DRAFT_EXISTS')
  // 失敗的情況都沒有留下籤表或草稿列（除了上面成功開始的那一個）
  assert.equal(await count(db, 'select count(*)::int n from league_offline_drafts'), 1)
  await db.close()
})

test('開始登錄（順序）：照網站送來的整份序列建籤表', async () => {
  const db = await dbP3()
  const l = await setup(db, { start: false, settings: { draft_order_type: 'linear' } })
  const seq = [...l.members, ...l.members, ...l.members]
  const r = await rpc(db, 'select public.offline_draft_start($1, $2, $3::uuid[], $4::uuid[]) r', [l.leagueId, l.commissioner, l.members, seq])
  assert.equal(r.ok, true)
  assert.deepEqual((await db.query('select manager_id from draft_picks where league_id = $1 order by pick_number', [l.leagueId])).rows.map((x) => x.manager_id), seq)
  await db.close()
})

// ── 儲存草稿 ──

test('儲存草稿：整份取代、revision +1、稽核記錄增減與移動', async () => {
  const db = await dbP3()
  const l = await setup(db)
  const e1 = fullEntries(l).slice(0, 4)
  const r1 = await save(db, l, 1, e1)
  assert.equal(r1.ok, true); assert.equal(r1.revision, 2)
  const e2 = [{ ...e1[0], slot: 3 }, e1[1], { managerId: l.members[2], slot: 1, playerId: l.P[12] }]
  const r2 = await save(db, l, 2, e2)
  assert.equal(r2.revision, 3)
  const stored = (await db.query('select manager_id, slot, player_id from league_offline_draft_entries where draft_id = $1 order by player_id', [l.draft.draftId])).rows
  assert.equal(stored.length, 3)
  const audit = (await db.query(`select changes from league_offline_draft_audit where league_id = $1 and action = 'save' order by id`, [l.leagueId])).rows.map((r) => r.changes)
  assert.equal(audit[0].added.length, 4)
  assert.deepEqual(audit[1].added, [[l.members[2], 1, l.P[12]]])
  assert.deepEqual(audit[1].removed.map((x) => x[2]).sort(), [e1[2].playerId, e1[3].playerId].sort())
  assert.deepEqual(audit[1].moved, [[e1[0].managerId, 3, e1[0].playerId]])
  // 籤表仍是空的
  assert.equal(await count(db, 'select count(*)::int n from draft_picks where league_id = $1 and player_id is not null', [l.leagueId]), 0)
  await db.close()
})

test('儲存草稿：有違規就整份拒絕（422，回傳全部違規），內容與 revision 不變；格式不對回 400', async () => {
  const db = await dbP3()
  const l = await setup(db)
  await save(db, l, 1, fullEntries(l).slice(0, 2))
  const bad = [...fullEntries(l).slice(0, 2), { managerId: l.members[1], slot: 1, playerId: l.P[14] }, { managerId: l.members[1], slot: 2, playerId: l.P[4] }]
  const r = await save(db, l, 2, bad)
  assert.equal(r.status, 422); assert.equal(r.code, 'VIOLATIONS')
  assert.deepEqual(r.violations.map((v) => v.code), ['R3', 'R4'])
  assert.match(r.error, /草稿有 2 個問題，沒有儲存/)
  assert.equal(await count(db, 'select count(*)::int n from league_offline_draft_entries where draft_id = $1', [l.draft.draftId]), 2)
  assert.equal((await db.query('select revision from league_offline_drafts where draft_id = $1', [l.draft.draftId])).rows[0].revision, 2)
  const f = await rpc(db, 'select public.offline_draft_save($1, $2, $3, 2, $4::jsonb) r', [l.leagueId, l.commissioner, l.draft.draftId, JSON.stringify({ not: 'array' })])
  assert.equal(f.status, 400); assert.equal(f.code, 'BAD_ENTRIES')
  await db.close()
})

test('R0：draft_id 不同（舊畫面）回 DRAFT_REPLACED、revision 不同回 REVISION_CONFLICT（附最新內容），不覆蓋別人的草稿', async () => {
  const db = await dbP3()
  const l = await setup(db)
  await save(db, l, 1, fullEntries(l).slice(0, 1))
  const conflict = await save(db, l, 1, fullEntries(l))
  assert.equal(conflict.code, 'REVISION_CONFLICT')
  assert.equal(conflict.latest.revision, 2)
  assert.deepEqual(conflict.latest.entries.map((e) => e.playerId), [fullEntries(l)[0].playerId])
  const replaced = await save(db, l, 2, fullEntries(l), await uuid(db))
  assert.equal(replaced.code, 'DRAFT_REPLACED'); assert.equal(replaced.latest.draftId, l.draft.draftId)
  assert.equal(await count(db, 'select count(*)::int n from league_offline_draft_entries where draft_id = $1', [l.draft.draftId]), 1)
  // 不是手動登錄、不在選秀前、沒鎖定、沒有草稿
  await db.query(`update league_statuses set status = 'drafting now' where league_id = $1`, [l.leagueId])
  assert.equal((await save(db, l, 2, [])).code, 'NOT_PRE_DRAFT')
  await db.query(`update league_statuses set status = 'pre-draft' where league_id = $1`, [l.leagueId])
  await db.query('delete from league_finalized_status where league_id = $1', [l.leagueId])
  assert.equal((await save(db, l, 2, [])).code, 'NOT_FINALIZED')
  const other = await setup(db, { start: false })
  assert.equal((await save(db, other, 1, [], await uuid(db))).code, 'DRAFT_REPLACED')
  await db.close()
})

// ── 送出 ──

test('送出：每隊第 k 位寫到該隊第 k 個順位、picked_at 有值、沒有時限；同一個交易完成選秀（post-draft & pre-season、球員 On Team）', async () => {
  const db = await dbP3()
  const l = await setup(db)
  // 每隊的 slot 故意倒著存：送出時依 slot 排序，不依儲存順序
  const entries = fullEntries(l).reverse()
  await save(db, l, 1, entries)
  const r = await submit(db, l, 2)
  assert.equal(r.ok, true); assert.equal(r.picks, 12)
  const picks = (await db.query('select pick_number, manager_id, player_id, picked_at, deadline, is_auto_picked from draft_picks where league_id = $1 order by pick_number', [l.leagueId])).rows
  assert.equal(picks.length, 12)
  for (const m of l.members) {
    const mine = picks.filter((p) => p.manager_id === m)
    const expected = entries.filter((e) => e.managerId === m).sort((a, b) => a.slot - b.slot).map((e) => e.playerId)
    assert.deepEqual(mine.map((p) => p.player_id), expected)
  }
  assert.ok(picks.every((p) => p.picked_at && p.deadline === null && p.is_auto_picked === false))
  assert.equal(await statusOf(db, l.leagueId), 'post-draft & pre-season')
  assert.equal(await count(db, `select count(*)::int n from league_player_ownership where league_id = $1 and status = 'On Team'`, [l.leagueId]), 12)
  assert.ok(await count(db, `select count(*)::int n from waiver_priority where league_id = $1`, [l.leagueId]) === 4)
  const row = (await db.query('select state, submitted_by, submitted_at from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0]
  assert.equal(row.state, 'submitted'); assert.equal(row.submitted_by, l.commissioner); assert.ok(row.submitted_at)
  assert.deepEqual((await db.query('select action from league_offline_draft_audit where league_id = $1 order by id', [l.leagueId])).rows.map((x) => x.action), ['start', 'save', 'submit'])
  // 送出後只讀
  assert.equal((await save(db, l, 2, entries)).code, 'ALREADY_SUBMITTED')
  assert.equal((await submit(db, l, 2)).code, 'ALREADY_SUBMITTED')
  assert.equal((await discard(db, l, 2)).code, 'ALREADY_SUBMITTED')
  await db.close()
})

test('送出的檢查：人數不足（R9）、球員存檔後變成不可選（R10）、硬停止（開始計分日前 1 天、日期無法判讀）', async () => {
  const db = await dbP3()
  const l = await setup(db)
  await save(db, l, 1, fullEntries(l).slice(0, 11))
  const r9 = await submit(db, l, 2)
  assert.equal(r9.status, 422); assert.deepEqual(r9.violations.map((v) => [v.code, v.message]), [['R9', 'ZZ 隊 4 還差 1 位']])
  await save(db, l, 2, fullEntries(l))
  await db.query('update player_list set available = false where player_id = $1', [l.P[4]])
  const r10 = await submit(db, l, 3)
  assert.deepEqual(r10.violations.map((v) => v.code), ['R3'])
  await db.query('update player_list set available = true where player_id = $1', [l.P[4]])
  const tomorrow = new Date(Date.now() + 8 * 3600_000 + 86400_000).toISOString().slice(0, 10).split('-').map(Number).join('.')
  await db.query('update league_settings set start_scoring_on = $2 where league_id = $1', [l.leagueId, tomorrow])
  assert.equal((await submit(db, l, 3)).code, 'HARD_STOP')
  await db.query(`update league_settings set start_scoring_on = 'March 28' where league_id = $1`, [l.leagueId])
  assert.equal((await submit(db, l, 3)).code, 'HARD_STOP')
  // 都沒有寫籤表
  assert.equal(await count(db, 'select count(*)::int n from draft_picks where league_id = $1 and player_id is not null', [l.leagueId]), 0)
  assert.equal(await statusOf(db, l.leagueId), 'pre-draft')
  await db.close()
})

test('送出途中失敗（完成選秀出錯）：整個回滾，草稿仍是 draft、籤表仍是空的', async () => {
  const db = await dbP3()
  const l = await setup(db)
  await save(db, l, 1, fullEntries(l))
  await db.query(`create or replace function public.finish_draft_for_league(p_league_id uuid) returns void language plpgsql as $$ begin raise exception 'ZZ 模擬失敗'; end $$`)
  await assert.rejects(() => submit(db, l, 2), /ZZ 模擬失敗/)
  assert.equal((await db.query('select state, revision from league_offline_drafts where league_id = $1', [l.leagueId])).rows[0].state, 'draft')
  assert.equal(await count(db, 'select count(*)::int n from draft_picks where league_id = $1 and player_id is null', [l.leagueId]), 12)
  assert.equal(await count(db, `select count(*)::int n from league_offline_draft_audit where league_id = $1 and action = 'submit'`, [l.leagueId]), 0)
  await db.close()
})

// ── 放棄草稿 ──

test('放棄草稿：要 draft_id 與 revision 都相同；成功後草稿、內容、空籤表刪除，稽核保留；重新開始是新的 draft_id，舊畫面的儲存被拒', async () => {
  const db = await dbP3()
  const l = await setup(db)
  await save(db, l, 1, fullEntries(l).slice(0, 3))
  assert.equal((await discard(db, l, 1)).code, 'REVISION_CONFLICT')
  assert.deepEqual(await discard(db, l, 2), { ok: true })
  assert.equal(await count(db, 'select count(*)::int n from league_offline_drafts where league_id = $1', [l.leagueId]), 0)
  assert.equal(await count(db, 'select count(*)::int n from league_offline_draft_entries where league_id = $1', [l.leagueId]), 0)
  assert.equal(await count(db, 'select count(*)::int n from draft_picks where league_id = $1', [l.leagueId]), 0)
  const audit = (await db.query('select action, changes from league_offline_draft_audit where league_id = $1 order by id', [l.leagueId])).rows
  assert.deepEqual(audit.map((a) => a.action), ['start', 'save', 'discard'])
  assert.equal(audit[2].changes.entries.length, 3)
  const again = await rpc(db, 'select public.offline_draft_start($1, $2, $3::uuid[]) r', [l.leagueId, l.commissioner, l.members])
  assert.notEqual(again.draftId, l.draft.draftId)
  assert.equal((await save(db, l, 1, [])).code, 'DRAFT_REPLACED', '舊 draft_id 不能覆蓋新草稿')
  await db.close()
})

// ── 解除鎖定、設定觸發器、即時選秀入口、隊伍移轉 ──

test('草稿期間：不能解除鎖定、不能改被鎖定的設定（期限可以改）、即時選秀的入口都拒絕；放棄後恢復', async () => {
  const db = await dbP3()
  const l = await setup(db)
  const unf = await rpc(db, 'select public.unfinalize_league_teams($1, $2) r', [l.leagueId, l.commissioner])
  assert.equal(unf.code, 'OFFLINE_DRAFT_STARTED'); assert.equal(unf.status, 409)
  for (const [col, val] of [['max_teams', 8], ['roster_positions', '{"C":2}'], ['foreigner_active_limit', 1], ['foreigner_on_team_limit', 1], ['draft_order_type', 'linear'], ['live_draft_time', '2030-01-01T04:00:00Z']]) {
    await assert.rejects(() => db.query(`update league_settings set ${col} = $2 where league_id = $1`, [l.leagueId, val]), /OFFLINE_DRAFT_LOCKED/, col)
  }
  await assert.rejects(() => db.query(`update league_settings set draft_type = 'Live Draft' where league_id = $1`, [l.leagueId]), /DRAFT_TYPE_LOCKED/)
  await db.query(`update league_settings set manual_draft_deadline = '2030-03-20T15:59:00Z', league_name = 'ZZ 改名', max_teams = max_teams where league_id = $1`, [l.leagueId])
  // 草稿期間已經有空籤表，draft_init 先以「已產生過」拒絕（沒有籤表時才輪到 MANUAL_ENTRY_LEAGUE，見 manual-draft-settings.test.mjs）
  assert.equal((await rpc(db, 'select public.draft_init($1, 3, $2::uuid[]) r', [l.leagueId, l.members])).code, 'DRAFT_EXISTS')
  assert.equal((await rpc(db, 'select public.draft_make_pick($1, $2, $3) r', [l.leagueId, l.members[0], l.P[4]])).code, 'MANUAL_ENTRY_LEAGUE')
  assert.equal(await rpc(db, 'select public.draft_tick_league($1) r', [l.leagueId]), 'manual_entry')
  // 盟主決定：草稿期間可以調整第 1 輪
  const reorder = await rpc(db, 'select public.draft_reorder($1, $2::uuid[]) r', [l.leagueId, [...l.members].reverse()])
  assert.equal(reorder.ok, true)
  await discard(db, l, 1)
  await db.query(`update league_settings set max_teams = 8 where league_id = $1`, [l.leagueId])
  assert.equal((await rpc(db, 'select public.unfinalize_league_teams($1, $2) r', [l.leagueId, l.commissioner])).ok, true)
  await db.close()
})

test('隊伍移轉：草稿期間與選秀進行中拒絕（鎖內檢查）；送出後恢復可以移轉', async () => {
  const db = await dbP3()
  const l = await setup(db)
  const newcomer = await uuid(db)
  await db.query('insert into managers (manager_id, name) values ($1, $2)', [newcomer, 'ZZ 新玩家'])
  const transfer = () => rpc(db, 'select public.transfer_league_manager($1, $2, $3) r', [l.leagueId, l.members[1], newcomer])
  const r1 = await transfer()
  assert.equal(r1.code, 'OFFLINE_DRAFT_STARTED'); assert.equal(r1.status, 409)
  // 移轉請求：草稿期間接受會被擋，但請求維持等待中（不像其他失敗會標成 failed）
  const req = (await db.query(`insert into league_transfer_requests (league_id, old_manager_id, new_manager_id) values ($1, $2, $3) returning id`, [l.leagueId, l.members[1], newcomer])).rows[0].id
  const accept = () => rpc(db, 'select public.accept_league_transfer_request($1, $2) r', [req, newcomer])
  const a1 = await accept()
  assert.equal(a1.code, 'OFFLINE_DRAFT_STARTED'); assert.equal(a1.request_status, 'pending')
  assert.equal((await db.query('select status from league_transfer_requests where id = $1', [req])).rows[0].status, 'pending')
  await save(db, l, 1, fullEntries(l))
  await submit(db, l, 2)
  const a2 = await accept()
  assert.equal(a2.ok, true)
  assert.equal((await db.query('select status from league_transfer_requests where id = $1', [req])).rows[0].status, 'accepted')
  // 其他原因的失敗照舊標成 failed
  const failReq = (await db.query(`insert into league_transfer_requests (league_id, old_manager_id, new_manager_id) values ($1, $2, $2) returning id`, [l.leagueId, newcomer])).rows[0].id
  assert.equal((await rpc(db, 'select public.accept_league_transfer_request($1, $2) r', [failReq, newcomer])).request_status, 'failed')
  const r2 = { ok: a2.ok }
  assert.equal(r2.ok, true)
  assert.equal(await count(db, 'select count(*)::int n from draft_picks where league_id = $1 and manager_id = $2', [l.leagueId, newcomer]), 3)
  const live = await seedLeague(db, { status: 'drafting now', settings: { draft_type: 'Live Draft' } })
  const other = await uuid(db)
  await db.query('insert into managers (manager_id, name) values ($1, $2)', [other, 'ZZ'])
  assert.equal((await rpc(db, 'select public.transfer_league_manager($1, $2, $3) r', [live.leagueId, live.members[1], other])).code, 'DRAFTING_NOW')
  await db.close()
})

test('資料表約束：同聯盟球員不能重複、每聯盟最多一份草稿、聯盟刪除時一併刪除', async () => {
  const db = await dbP3()
  const l = await setup(db)
  await assert.rejects(() => db.query(`insert into league_offline_draft_entries (draft_id, league_id, manager_id, slot, player_id) values ($1, $2, $3, 1, $4), ($1, $2, $5, 1, $4)`, [l.draft.draftId, l.leagueId, l.members[0], l.P[4], l.members[1]]), /league_offline_draft_entries_player_uniq/)
  await assert.rejects(() => db.query(`insert into league_offline_drafts (league_id, state, rounds, started_by) values ($1, 'draft', 3, $2)`, [l.leagueId, l.commissioner]), /unique|duplicate/i)
  await assert.rejects(() => db.query(`update league_offline_drafts set state = 'submitted' where league_id = $1`, [l.leagueId]), /check/i, '送出必須有送出時間')
  await db.query('delete from league_settings where league_id = $1', [l.leagueId])
  assert.equal(await count(db, 'select count(*)::int n from league_offline_drafts where league_id = $1', [l.leagueId]), 0)
  assert.equal(await count(db, 'select count(*)::int n from league_offline_draft_audit where league_id = $1', [l.leagueId]), 0)
  await db.close()
})
