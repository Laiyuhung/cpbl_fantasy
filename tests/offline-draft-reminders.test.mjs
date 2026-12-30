// #503／#511 手動登錄選秀 P6（migration 20270181）：登錄期限提醒 offline_draft_run_reminders()。
// PGlite 沒有 pg_cron：只執行函式定義，排程段落用靜態檢查；notify_one 換成記錄呼叫的替身。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readRepo, seedLeague } from './pglite-league-fixture.mjs'
import { dbP3, extractFn, rpc } from './pglite-offline-draft.mjs'

const MIG = readRepo('supabase/migrations/20270181_offline_draft_reminders.sql')
const ROLLBACK = readRepo('supabase/rollbacks/rollback_offline_draft_reminders.sql')
const FN = extractFn(MIG, 'offline_draft_run_reminders')

// 台灣今天 ± days：日期字串（YYYY-MM-DD）與開始計分日格式（YYYY.M.D）
const tw = (days) => { const d = new Date(Date.now() + 8 * 3600_000); d.setUTCDate(d.getUTCDate() + days); return d }
const isoDate = (days) => tw(days).toISOString().slice(0, 10)
const scoring = (days) => { const d = tw(days); return `${d.getUTCFullYear()}.${d.getUTCMonth() + 1}.${d.getUTCDate()}` }
const deadlineAt = (days) => `${isoDate(days)}T23:59:00+08:00`

async function setupDb() {
  const db = await dbP3()
  await db.exec(`
    create table public.notify_calls (id serial primary key, manager_id uuid, league_id uuid, kind text, title text, body text, link text, dedupe text);
    create or replace function public.notify_one(p_manager uuid, p_league uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text default null)
    returns void language sql as $$ insert into public.notify_calls (manager_id, league_id, kind, title, body, link, dedupe) values (p_manager, p_league, p_kind, p_title, p_body, p_link, p_dedupe) $$;
  `)
  await db.exec(FN)
  return db
}
async function league(db, { deadline = null, start = scoring(60), draftType = 'Manual Entry', status = 'pre-draft', coAdmin = true } = {}) {
  const l = await seedLeague(db, { teams: 4, status, settings: { draft_type: draftType, manual_draft_deadline: deadline, start_scoring_on: start, roster_positions: { C: 1, BN: 2 } } })
  if (coAdmin) await db.query(`update league_members set role = 'Co-Commissioner' where league_id = $1 and manager_id = $2`, [l.leagueId, l.members[1]])
  return l
}
const callsFor = async (db, leagueId) => (await db.query('select manager_id, kind, title, body, link, dedupe from notify_calls where league_id = $1 order by manager_id', [leagueId])).rows
const eventOf = (dedupe) => dedupe.split(':')[3]

test('事件：期限前 3 天、前 1 天、當天、逾期第 2／4／6 天；其他天不提醒', async () => {
  const db = await setupDb()
  const cases = [[3, 'd-3'], [1, 'd-1'], [0, 'd0'], [-2, 'overdue'], [-4, 'overdue'], [-6, 'overdue'], [2, null], [-1, null], [-3, null], [-8, null], [10, null]]
  const leagues = []
  for (const [days, ev] of cases) leagues.push({ l: await league(db, { deadline: deadlineAt(days) }), days, ev })
  const sent = await rpc(db, 'select public.offline_draft_run_reminders() r')
  for (const { l, days, ev } of leagues) {
    const c = await callsFor(db, l.leagueId)
    if (!ev) { assert.equal(c.length, 0, `期限 ${days} 天`); continue }
    assert.equal(c.length, 2, `期限 ${days} 天：管理員與共同管理員各一封`)
    assert.ok(c.every((x) => eventOf(x.dedupe) === ev && x.kind === 'draft' && x.link === `/league/${l.leagueId}/draft`), `期限 ${days} 天`)
    assert.deepEqual(c.map((x) => x.manager_id).sort(), [l.members[0], l.members[1]].sort())
  }
  assert.equal(sent, 12)
  await db.close()
})

test('硬停止：前 1 天與當天優先於期限事件；之後不再提醒；還沒開始登錄與草稿中的內容不同、去重鍵帶 draft_id', async () => {
  const db = await setupDb()
  const pre = await league(db, { deadline: deadlineAt(0), start: scoring(2) })   // 硬停止＝明天
  const stop = await league(db, { deadline: deadlineAt(-1), start: scoring(1) }) // 硬停止＝今天
  const after = await league(db, { deadline: deadlineAt(-2), start: scoring(0) }) // 硬停止＝昨天（逾期第 2 天仍會提醒）
  const drafting = await league(db, { deadline: deadlineAt(3) })
  const start = await rpc(db, 'select public.offline_draft_start($1, $2, $3::uuid[]) r', [drafting.leagueId, drafting.commissioner, drafting.members])
  await rpc(db, 'select public.offline_draft_run_reminders() r')
  assert.equal(eventOf((await callsFor(db, pre.leagueId))[0].dedupe), 'hardstop-1')
  assert.equal(eventOf((await callsFor(db, stop.leagueId))[0].dedupe), 'hardstop')
  assert.match((await callsFor(db, stop.leagueId))[0].body, /請聯絡網站管理員/)
  assert.equal(eventOf((await callsFor(db, after.leagueId))[0].dedupe), 'overdue')
  const none = (await callsFor(db, pre.leagueId))[0]
  assert.match(none.dedupe, new RegExp(`^offline-remind:${pre.leagueId}:none:hardstop-1:${isoDate(0)}$`))
  assert.match(none.body, /請開始登錄選秀結果/)
  const d = (await callsFor(db, drafting.leagueId))[0]
  assert.equal(d.dedupe, `offline-remind:${drafting.leagueId}:${start.draftId}:d-3:${isoDate(0)}`)
  assert.match(d.body, /請完成並送出選秀結果/)
  await db.close()
})

test('不提醒：線上即時選秀、已送出、不在選秀前、沒有期限也還沒到硬停止；只通知管理員與共同管理員', async () => {
  const db = await setupDb()
  const live = await league(db, { deadline: deadlineAt(0), draftType: 'Live Draft' })
  const drafting = await league(db, { deadline: deadlineAt(0), status: 'post-draft & pre-season' })
  const noDeadline = await league(db, { deadline: null })
  const onlyCommish = await league(db, { deadline: deadlineAt(1), coAdmin: false })
  const submitted = await league(db, { deadline: deadlineAt(0) })
  await db.query(`insert into league_offline_drafts (league_id, state, rounds, started_by, submitted_at) values ($1, 'submitted', 3, $2, now())`, [submitted.leagueId, submitted.commissioner])
  await rpc(db, 'select public.offline_draft_run_reminders() r')
  for (const l of [live, drafting, noDeadline, submitted]) assert.equal((await callsFor(db, l.leagueId)).length, 0)
  assert.deepEqual((await callsFor(db, onlyCommish.leagueId)).map((x) => x.manager_id), [onlyCommish.commissioner])
  await db.close()
})

test('同一天重跑：去重鍵相同（notify_one 的唯一鍵會擋掉重複通知）', async () => {
  const db = await setupDb()
  const l = await league(db, { deadline: deadlineAt(1) })
  await rpc(db, 'select public.offline_draft_run_reminders() r')
  await rpc(db, 'select public.offline_draft_run_reminders() r')
  const keys = (await callsFor(db, l.leagueId)).map((x) => x.dedupe)
  assert.equal(keys.length, 4)
  assert.equal(new Set(keys).size, 1, '兩位管理員同一個去重鍵（notifications 的唯一鍵含收件人）')
  await db.close()
})

test('migration 與還原檔：前置檢查、排程每天台灣 09:00、只給 service_role、可重複執行；還原停排程並刪函式', () => {
  assert.match(MIG, /raise exception '請先套用 20270180_offline_draft_functions\.sql'/)
  assert.match(MIG, /perform cron\.schedule\('offline-draft-reminders', '0 1 \* \* \*', 'select public\.offline_draft_run_reminders\(\);'\);/)
  assert.match(MIG, /if exists \(select 1 from cron\.job where jobname = 'offline-draft-reminders'\) then\s+perform cron\.unschedule\('offline-draft-reminders'\);/)
  assert.match(MIG, /revoke all on function public\.offline_draft_run_reminders\(\) from public, anon, authenticated;/)
  assert.match(MIG, /values \('20270181_offline_draft_reminders'\)/)
  assert.match(ROLLBACK, /perform cron\.unschedule\('offline-draft-reminders'\)/)
  assert.match(ROLLBACK, /drop function if exists public\.offline_draft_run_reminders\(\);/)
  assert.match(ROLLBACK, /delete from public\.schema_migrations where version = '20270181_offline_draft_reminders'/)
  assert.doesNotMatch(FN, /delete from|update league_offline|offline_draft_submit|offline_draft_discard/i, '不自動刪草稿、不自動送出')
})
