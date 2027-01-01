// #511：登錄期限提醒改成「期限前 7 天起每天提醒」（migration 20270184）。其餘規則（前 1 天、當天、逾期、硬停止）與 20270181 相同，那份測試仍然有效。
// PGlite 沒有 pg_cron：只執行函式定義（排程沿用 20270181），notify_one 換成記錄呼叫的替身。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readRepo, seedLeague } from './pglite-league-fixture.mjs'
import { dbP3, extractFn, rpc } from './pglite-offline-draft.mjs'

const MIG = readRepo('supabase/migrations/20270184_offline_draft_reminders_daily.sql')
const ROLLBACK = readRepo('supabase/rollbacks/rollback_offline_draft_reminders_daily.sql')
const FN = extractFn(MIG, 'offline_draft_run_reminders')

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
async function league(db, { deadline = null, start = scoring(60), status = 'pre-draft' } = {}) {
  return seedLeague(db, { teams: 4, status, settings: { draft_type: 'Manual Entry', manual_draft_deadline: deadline, start_scoring_on: start, roster_positions: { C: 1, BN: 2 } } })
}
const callsFor = async (db, id) => (await db.query('select manager_id, title, body, dedupe from notify_calls where league_id = $1 order by manager_id', [id])).rows
const eventOf = (d) => d.split(':')[3]

test('期限前 7～2 天每天一則（事件 d-7…d-2，標題寫還剩幾天）；前 1 天、當天、逾期第 2 天照舊；期限前 8 天與逾期第 1、3 天不提醒', async () => {
  const db = await setupDb()
  const cases = [[8, null], [7, 'd-7'], [6, 'd-6'], [5, 'd-5'], [4, 'd-4'], [3, 'd-3'], [2, 'd-2'], [1, 'd-1'], [0, 'd0'], [-1, null], [-2, 'overdue'], [-3, null]]
  const leagues = []
  for (const [days, ev] of cases) leagues.push({ l: await league(db, { deadline: deadlineAt(days) }), days, ev })
  await rpc(db, 'select public.offline_draft_run_reminders() r')
  for (const { l, days, ev } of leagues) {
    const c = await callsFor(db, l.leagueId)
    if (!ev) { assert.equal(c.length, 0, `期限 ${days} 天`); continue }
    assert.equal(c.length, 1, `期限 ${days} 天：只有主委一位管理員`)
    assert.equal(eventOf(c[0].dedupe), ev, `期限 ${days} 天`)
    if (days >= 2 && days <= 7) assert.match(c[0].title, new RegExp(`登錄期限還有 ${days} 天`))
    if (days === 1) assert.match(c[0].title, /登錄期限是明天/)
  }
  await db.close()
})

test('連續 7 天的每一天都有提醒、每天的去重鍵不同（同一天重跑相同）；已送出的聯盟不提醒', async () => {
  const db = await setupDb()
  const keys = new Set()
  for (let left = 7; left >= 0; left--) {
    const l = await league(db, { deadline: deadlineAt(left) })
    await rpc(db, 'select public.offline_draft_run_reminders() r'); await rpc(db, 'select public.offline_draft_run_reminders() r')
    const c = await callsFor(db, l.leagueId)
    assert.equal(c.length, 2, `剩 ${left} 天：重跑兩次只是同一個去重鍵被呼叫兩次`)
    assert.equal(new Set(c.map((x) => x.dedupe)).size, 1)
    keys.add(eventOf(c[0].dedupe))
  }
  assert.equal(keys.size, 8, 'd-7…d-1、d0 共 8 種')
  const submitted = await league(db, { deadline: deadlineAt(3) })
  await db.query(`insert into league_offline_drafts (league_id, state, rounds, started_by, submitted_at) values ($1, 'submitted', 3, $2, now())`, [submitted.leagueId, submitted.commissioner])
  await rpc(db, 'select public.offline_draft_run_reminders() r')
  assert.equal((await callsFor(db, submitted.leagueId)).length, 0)
  await db.close()
})

test('硬停止優先於每日提醒；沒有設定期限就沒有 d-N 事件', async () => {
  const db = await setupDb()
  const stop = await league(db, { deadline: deadlineAt(5), start: scoring(1) })   // 硬停止＝今天，期限還有 5 天
  const pre = await league(db, { deadline: deadlineAt(4), start: scoring(2) })    // 硬停止＝明天
  const none = await league(db, { deadline: null })
  await rpc(db, 'select public.offline_draft_run_reminders() r')
  assert.equal(eventOf((await callsFor(db, stop.leagueId))[0].dedupe), 'hardstop')
  assert.equal(eventOf((await callsFor(db, pre.leagueId))[0].dedupe), 'hardstop-1')
  assert.equal((await callsFor(db, none.leagueId)).length, 0)
  await db.close()
})

test('migration 與還原檔：前置檢查 20270181、只換函式不動排程、只給 service_role、登記；還原成 3 天／1 天／當天版本', () => {
  assert.match(MIG, /raise exception '請先套用 20270181_offline_draft_reminders\.sql'/)
  assert.doesNotMatch(MIG, /cron\.schedule|cron\.unschedule/, '不動排程')
  assert.match(MIG, /grant execute on function public\.offline_draft_run_reminders\(\) to service_role/)
  assert.match(MIG, /values \('20270184_offline_draft_reminders_daily'\)/)
  assert.doesNotMatch(FN, /delete from|update league_offline|offline_draft_submit|offline_draft_discard/i, '不自動刪草稿、不自動送出')
  assert.match(ROLLBACK, /v_today = v_deadline - 3/)
  assert.doesNotMatch(ROLLBACK, /v_deadline - 7/)
  assert.match(ROLLBACK, /delete from public\.schema_migrations where version = '20270184_offline_draft_reminders_daily'/)
})
