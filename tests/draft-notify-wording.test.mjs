// 選秀推播文字改版（migration 20270185）：「輪到你」「再 3 順位就輪到你」兩種 draft 通知的標題與內文。
// 用 PGlite 實跑 draft_notify_progress，搭配真的 notify_one（20270113）、notify_league_name（20270103）、
// draft_pick_duration_seconds（20261118），比對寫進 notifications 表的標題、內文、連結與去重鍵，不是比對 SQL 字串。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshLeagueDb, markApplied, readRepo, seedLeague, seedPicks, seedPlayers } from './pglite-league-fixture.mjs'
import { extractFn } from './pglite-offline-draft.mjs'
import { NOTIFICATION_KINDS } from '../src/lib/shared/notificationKinds.js'

const MIG = readRepo('supabase/migrations/20270185_draft_notify_wording.sql')
const ROLLBACK = readRepo('supabase/rollbacks/rollback_draft_notify_wording.sql')
const ORIGINAL = readRepo('supabase/migrations/20270112_draft_notify.sql')
const between = (text, start, end) => {
  const s = text.indexOf(start)
  assert.ok(s >= 0, `找不到 ${start}`)
  const e = text.indexOf(end, s)
  return text.slice(s, e + end.length)
}
const fnOf = (text) => between(text, 'create or replace function public.draft_notify_progress(', 'end $$;')
const NOTIFY_ONE = between(readRepo('supabase/migrations/20270113_invite_force_notify.sql'), 'create or replace function public.notify_one(', 'end $$;')
const LEAGUE_NAME = extractFn(readRepo('supabase/migrations/20270103_notifications.sql'), 'notify_league_name')
const DURATION = extractFn(readRepo('supabase/migrations/20261118_draft_realtime_and_autopick.sql'), 'draft_pick_duration_seconds')

async function setupDb({ applied = true } = {}) {
  const db = await freshLeagueDb()
  await db.exec(`
    create table public.notifications (
      id uuid primary key default gen_random_uuid(),
      manager_id uuid not null references public.managers(manager_id) on delete cascade,
      league_id uuid, kind text not null, title text not null, body text, link text, dedupe_key text,
      created_at timestamptz not null default now(), read_at timestamptz, pushed_at timestamptz
    );
    create unique index notifications_dedupe on public.notifications (manager_id, dedupe_key) where dedupe_key is not null;
    create table public.system_settings (key text primary key, value_bool boolean);
    create or replace function public.notify_pref_allows(p_manager uuid, p_league uuid, p_kind text) returns boolean language sql as $$ select true $$;
  `)
  await db.exec(NOTIFY_ONE)
  await db.exec(LEAGUE_NAME)
  await db.exec(DURATION)
  await db.exec(fnOf(ORIGINAL)) // 正式庫目前的版本（20270112）
  if (applied) await markApplied(db, '20270112_draft_notify')
  return db
}
const progress = (db, leagueId) => db.query('select public.draft_notify_progress($1)', [leagueId])
const notes = async (db, leagueId) => (await db.query(
  `select n.manager_id, n.kind, n.title, n.body, n.link, n.dedupe_key, dp.pick_number
     from notifications n left join draft_picks dp on n.dedupe_key in ('draft-turn:' || dp.pick_id, 'draft-soon:' || dp.pick_id)
    where n.league_id = $1 order by n.dedupe_key`, [leagueId])).rows
const turnOf = (rows) => rows.filter((r) => r.dedupe_key.startsWith('draft-turn:'))
const soonOf = (rows) => rows.filter((r) => r.dedupe_key.startsWith('draft-soon:'))

/** teams 隊、S型 rounds 輪，前 picked 個順位已經選走 */
async function draft(db, { teams, rounds, picked = 0, pickTime = '1 Minute' }) {
  const l = await seedLeague(db, { teams, status: 'drafting now', settings: { draft_type: 'Live Draft', live_draft_pick_time: pickTime } })
  const players = await seedPlayers(db, picked)
  await seedPicks(db, l.leagueId, l.members, rounds, { playerIds: players })
  const pickOf = async (n) => (await db.query('select * from draft_picks where league_id = $1 and pick_number = $2', [l.leagueId, n])).rows[0]
  return { ...l, pickOf }
}

test('migration：前置條件沒登記 20270112 就擋下，訊息提示先確認函式與觸發器、再確認登記', async () => {
  const db = await setupDb({ applied: false })
  await assert.rejects(db.exec(MIG), /找不到 20270112_draft_notify 的登記：請先確認函式 draft_notify_progress 與觸發器 notify_draft_pick、notify_draft_start 是否已套用，再確認 schema_migrations 的登記/)
  await db.close()
})

test('選秀開始（1 Minute）：第 1 順位收到「輪到你選秀了」、第 4 順位收到「再 3 順位就輪到你」（新文字、連結與去重鍵不變）', async () => {
  const db = await setupDb()
  await db.exec(MIG)
  const l = await draft(db, { teams: 4, rounds: 3, pickTime: '1 Minute' })
  await progress(db, l.leagueId)
  const rows = await notes(db, l.leagueId)
  const p1 = await l.pickOf(1)
  const p4 = await l.pickOf(4)
  assert.equal(rows.length, 2)
  assert.deepEqual(turnOf(rows).map(({ pick_number, ...r }) => r), [{
    manager_id: p1.manager_id,
    kind: 'draft',
    title: 'ZZ 測試聯盟：輪到你選秀了',
    body: '第 1 順位（第 1 輪），你有 1 分鐘可以選，時間到自動選秀', // 1 Minute ＝ 60＋10 秒緩衝 ＝ 70 秒 → 整數除法 1 分鐘（原本邏輯）
    link: `/league/${l.leagueId}/draft`,
    dedupe_key: `draft-turn:${p1.pick_id}`,
  }])
  assert.deepEqual(soonOf(rows).map(({ pick_number, ...r }) => r), [{
    manager_id: p4.manager_id,
    kind: 'draft',
    title: 'ZZ 測試聯盟：再 3 順位就輪到你',
    body: '你是第 4 順位（第 1 輪），現在輪到第 1 順位，可以先準備',
    link: `/league/${l.leagueId}/draft`,
    dedupe_key: `draft-soon:${p4.pick_id}`,
  }])
  await db.close()
})

test('維護者的例子：現在輪到第 8 順位 → 第 11 順位（第 2 輪）收到預告；時限不滿 1 分鐘顯示秒數（30 Seconds → 40 秒，原本邏輯）', async () => {
  const db = await setupDb()
  await db.exec(MIG)
  const l = await draft(db, { teams: 6, rounds: 3, picked: 7, pickTime: '30 Seconds' })
  await progress(db, l.leagueId)
  const rows = await notes(db, l.leagueId)
  assert.deepEqual(turnOf(rows).map((r) => [r.pick_number, r.kind, r.title, r.body]), [
    [8, 'draft', 'ZZ 測試聯盟：輪到你選秀了', '第 8 順位（第 2 輪），你有 40 秒可以選，時間到自動選秀'],
  ])
  assert.deepEqual(soonOf(rows).map((r) => [r.pick_number, r.kind, r.title, r.body]), [
    [11, 'draft', 'ZZ 測試聯盟：再 3 順位就輪到你', '你是第 11 順位（第 2 輪），現在輪到第 8 順位，可以先準備'],
  ])
  await db.close()
})

test('時限算不出來（draft_pick_duration_seconds 出錯）時不顯示時限', async () => {
  const db = await setupDb()
  await db.exec(MIG)
  await db.exec(`create or replace function public.draft_pick_duration_seconds(p_pick_time text) returns integer language plpgsql as $$ begin raise exception 'ZZ'; end $$;`)
  const l = await draft(db, { teams: 4, rounds: 2, picked: 4 })
  await progress(db, l.leagueId)
  assert.deepEqual(turnOf(await notes(db, l.leagueId)).map((r) => r.body), ['第 5 順位（第 2 輪），時間到自動選秀'])
  await db.close()
})

test('同一順位重複觸發不重發；預告的人和現在輪到的人是同一位時不預告（原本邏輯）', async () => {
  const db = await setupDb()
  await db.exec(MIG)
  const l = await draft(db, { teams: 2, rounds: 3 }) // S型：A B B A A B → 第 1 順位 A、第 4 順位也是 A
  await progress(db, l.leagueId)
  await progress(db, l.leagueId)
  const rows = await notes(db, l.leagueId)
  assert.equal(turnOf(rows).length, 1)
  assert.equal(soonOf(rows).length, 0)
  await db.close()
})

test('migration 可重複執行，並登記 20270185_draft_notify_wording', async () => {
  const db = await setupDb()
  await db.exec(MIG)
  await db.exec(MIG)
  const { rows } = await db.query(`select version from schema_migrations where version = '20270185_draft_notify_wording'`)
  assert.equal(rows.length, 1)
  await db.close()
})

test('rollback：還原成 20270112 的文字並取消登記', async () => {
  const db = await setupDb()
  await db.exec(MIG)
  await db.exec(ROLLBACK)
  const l = await draft(db, { teams: 6, rounds: 3, picked: 7, pickTime: '1 Minute' })
  await progress(db, l.leagueId)
  const rows = await notes(db, l.leagueId)
  assert.deepEqual(rows.map((r) => [r.kind, r.title, r.body]).sort(), [
    ['draft', 'ZZ 測試聯盟：再 3 手就輪到你選秀', '你是第 2 輪（總第 11 順位），現在輪到第 8 順位，可以先準備'],
    ['draft', 'ZZ 測試聯盟：輪到你選秀了', '第 2 輪（總第 8 順位），每手 1 分鐘，時間到會自動幫你選'],
  ].sort())
  const { rows: mig } = await db.query(`select version from schema_migrations where version = '20270185_draft_notify_wording'`)
  assert.equal(mig.length, 0)
  await db.close()
})

// 靜態：新版函式去掉字串與註解後，和 20270112 完全相同（只改文字，沒改邏輯、觸發時機或去重鍵）；rollback 的函式和 20270112 一字不差
//   文字裡「第幾輪、第幾順位」的前後順序有對調，所以訊息裡的 v_cur／v_soon 的 round_number::text、pick_number::text 視為同一個欄位再比
const code = (s) => s.replace(/--[^\n]*/g, '').replace(/'[^']*'/g, "''").replace(/\b(v_cur|v_soon)\.(round_number|pick_number)::text/g, '$1.N::text').replace(/\s+/g, ' ').trim()
test('只改文字：新版函式除了字串與註解之外和 20270112 相同；去重鍵前綴不變；rollback 的函式本體與 20270112 一致', () => {
  assert.equal(code(fnOf(MIG)), code(fnOf(ORIGINAL)))
  assert.match(fnOf(MIG), /'draft-turn:' \|\| v_cur\.pick_id::text/)
  assert.match(fnOf(MIG), /'draft-soon:' \|\| v_soon\.pick_id::text/)
  assert.equal(fnOf(ROLLBACK), fnOf(ORIGINAL))
})

// 權限：實際查資料庫（不是比對 SQL 文字，註解掉 revoke 也會被抓到）。
//   create or replace 會保留既有權限，所以先 drop 再執行，確認是這一份檔案自己的 revoke 把 PUBLIC 預設的 execute 拿掉。
const canExec = async (db, role) => (await db.query(`select has_function_privilege($1, 'public.draft_notify_progress(uuid)', 'execute') as ok`, [role])).rows[0].ok
for (const [name, sqlOf] of [['migration', () => MIG], ['rollback', () => ROLLBACK]]) {
  test(`權限：${name} 新建的 draft_notify_progress，anon、authenticated 都不能執行`, async () => {
    const db = await setupDb()
    await db.exec('drop function public.draft_notify_progress(uuid)')
    await db.exec('create function public.draft_notify_progress(p_league uuid) returns void language plpgsql as $$ begin end $$')
    assert.equal(await canExec(db, 'anon'), true, '前提：沒有 revoke 時 PUBLIC 預設可以執行')
    await db.exec('drop function public.draft_notify_progress(uuid)')
    await db.exec(sqlOf())
    assert.equal(await canExec(db, 'anon'), false)
    assert.equal(await canExec(db, 'authenticated'), false)
    await db.close()
  })
}

test('通知設定與說明頁的「選秀」描述改成「再 3 順位」，不再寫「再 3 手」「時間到會自動幫你選」', () => {
  const k = NOTIFICATION_KINDS.find((x) => x.id === 'draft')
  assert.match(k.prefDesc, /再 3 順位就輪到你/)
  assert.match(k.guideDesc, /再 3 順位就輪到你/)
  assert.doesNotMatch(`${k.prefDesc}${k.guideDesc}`, /再 3 手|自動幫你選|每手/)
})
