// #511：登錄期限提醒改成「期限前 7 天起每天提醒」（migration 20270184），並修 #556 審查的兩個問題：
//   · 去重鍵不含 draft_id：同一天開始／放棄／重建草稿後重跑，不會重複通知；部署當天相容舊格式的鍵
//   · 硬停止之後不再發「仍可登錄」這類提醒
// 用真的 notifications 表（唯一索引 manager_id + dedupe_key）與真的 notify_one（20270113，on conflict do nothing）驗證去重，
// 不是比對產生的字串。PGlite 沒有 pg_cron：只執行函式定義（排程沿用 20270181）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readRepo, seedLeague } from './pglite-league-fixture.mjs'
import { dbP3, extractFn, rpc } from './pglite-offline-draft.mjs'

const MIG = readRepo('supabase/migrations/20270184_offline_draft_reminders_daily.sql')
const ROLLBACK = readRepo('supabase/rollbacks/rollback_offline_draft_reminders_daily.sql')
const FN = extractFn(MIG, 'offline_draft_run_reminders')
const NOTIFY_SRC = readRepo('supabase/migrations/20270113_invite_force_notify.sql')
const REAL_NOTIFY_ONE = NOTIFY_SRC.slice(NOTIFY_SRC.indexOf('create or replace function public.notify_one('), NOTIFY_SRC.indexOf('end $$;') + 'end $$;'.length)

const tw = (days) => { const d = new Date(Date.now() + 8 * 3600_000); d.setUTCDate(d.getUTCDate() + days); return d }
const isoDate = (days) => tw(days).toISOString().slice(0, 10)
const scoring = (days) => { const d = tw(days); return `${d.getUTCFullYear()}.${d.getUTCMonth() + 1}.${d.getUTCDate()}` }
const deadlineAt = (days) => `${isoDate(days)}T23:59:00+08:00`
const run = (db) => rpc(db, 'select public.offline_draft_run_reminders() r')

async function setupDb() {
  const db = await dbP3()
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
  await db.exec(REAL_NOTIFY_ONE) // 真的 notify_one：總開關、偏好、insert … on conflict do nothing
  await db.exec(FN)
  return db
}
async function league(db, { deadline = null, start = scoring(60), status = 'pre-draft', coAdmin = false } = {}) {
  const l = await seedLeague(db, { teams: 4, status, settings: { draft_type: 'Manual Entry', manual_draft_deadline: deadline, start_scoring_on: start, roster_positions: { C: 1, BN: 2 } } })
  if (coAdmin) await db.query(`update league_members set role = 'Co-Commissioner' where league_id = $1 and manager_id = $2`, [l.leagueId, l.members[1]])
  return l
}
const rows = async (db, id) => (await db.query('select manager_id, title, body, dedupe_key from notifications where league_id = $1 order by dedupe_key, manager_id', [id])).rows
const total = async (db) => (await db.query('select count(*)::int n from notifications')).rows[0].n
const eventOf = (k) => k.split(':')[2]

test('期限前 7～2 天每天一則（事件 d-7…d-2，標題寫還剩幾天）；前 1 天、當天、逾期第 2 天照舊；前 8 天與逾期第 1、3 天不提醒', async () => {
  const db = await setupDb()
  const cases = [[8, null], [7, 'd-7'], [6, 'd-6'], [5, 'd-5'], [4, 'd-4'], [3, 'd-3'], [2, 'd-2'], [1, 'd-1'], [0, 'd0'], [-1, null], [-2, 'overdue'], [-3, null]]
  const leagues = []
  for (const [days, ev] of cases) leagues.push({ l: await league(db, { deadline: deadlineAt(days) }), days, ev })
  await run(db)
  for (const { l, days, ev } of leagues) {
    const c = await rows(db, l.leagueId)
    if (!ev) { assert.equal(c.length, 0, `期限 ${days} 天`); continue }
    assert.equal(c.length, 1, `期限 ${days} 天：只有主委一位管理員`)
    assert.equal(c[0].dedupe_key, `offline-remind:${l.leagueId}:${ev}:${isoDate(0)}`, '去重鍵：聯盟、事件、台灣日期（沒有 draft_id）')
    if (days >= 2 && days <= 7) assert.match(c[0].title, new RegExp(`登錄期限還有 ${days} 天`))
    if (days === 1) assert.match(c[0].title, /登錄期限是明天/)
  }
  await db.close()
})

test('同一天重跑不重複（真的唯一索引）；已送出的聯盟不提醒', async () => {
  const db = await setupDb()
  const l = await league(db, { deadline: deadlineAt(5), coAdmin: true })
  await run(db)
  const first = await total(db)
  assert.equal(first, 2, '主委與共同管理員各一則')
  await run(db); await run(db)
  assert.equal(await total(db), first, '同一天重跑多次都不會多發')
  const submitted = await league(db, { deadline: deadlineAt(3) })
  await db.query(`insert into league_offline_drafts (league_id, state, rounds, started_by, submitted_at) values ($1, 'submitted', 3, $2, now())`, [submitted.leagueId, submitted.commissioner])
  await run(db)
  assert.equal((await rows(db, submitted.leagueId)).length, 0)
  assert.equal((await rows(db, l.leagueId)).length, 2)
  await db.close()
})

test('同一天提醒後「開始登錄、放棄草稿、重新建立草稿」再執行，仍不重複（去重鍵不含 draft_id）', async () => {
  const db = await setupDb()
  const l = await league(db, { deadline: deadlineAt(5) })
  await run(db)
  assert.equal((await rows(db, l.leagueId)).length, 1)
  const st = await rpc(db, 'select public.offline_draft_start($1, $2, $3::uuid[]) r', [l.leagueId, l.commissioner, l.members])
  assert.equal(st.ok, true, JSON.stringify(st))
  await run(db)
  assert.equal((await rows(db, l.leagueId)).length, 1, '開始草稿後重跑：以前會多發一則（鍵裡的 none 變成 draft_id）')
  const dc = await rpc(db, 'select public.offline_draft_discard($1, $2, $3, $4) r', [l.leagueId, l.commissioner, st.draftId, st.revision])
  assert.equal(dc.ok, true, JSON.stringify(dc))
  await run(db)
  assert.equal((await rows(db, l.leagueId)).length, 1, '放棄草稿後重跑')
  const st2 = await rpc(db, 'select public.offline_draft_start($1, $2, $3::uuid[]) r', [l.leagueId, l.commissioner, l.members])
  assert.equal(st2.ok, true); assert.notEqual(st2.draftId, st.draftId, '新的草稿編號')
  await run(db)
  assert.equal((await rows(db, l.leagueId)).length, 1, '重新建立草稿後重跑')
  assert.equal((await rows(db, l.leagueId))[0].dedupe_key, `offline-remind:${l.leagueId}:d-5:${isoDate(0)}`)
  await db.close()
})

test('下一個台灣日期仍會提醒：昨天的提醒不會擋掉今天的（鍵含日期）', async () => {
  const db = await setupDb()
  const l = await league(db, { deadline: deadlineAt(5) })
  // 昨天（期限前 6 天）已經提醒過
  await db.query(`insert into notifications (manager_id, league_id, kind, title, dedupe_key) values ($1, $2, 'draft', '昨天', $3)`, [l.commissioner, l.leagueId, `offline-remind:${l.leagueId}:d-6:${isoDate(-1)}`])
  await run(db)
  const c = await rows(db, l.leagueId)
  assert.equal(c.length, 2)
  assert.deepEqual(c.map((x) => eventOf(x.dedupe_key)).sort(), ['d-5', 'd-6'])
  await db.close()
})

test('部署當天相容：同一天已用舊格式（含 draft_id 或 none）發過，就不再發；別天或別的事件的舊鍵不擋', async () => {
  const db = await setupDb()
  const a = await league(db, { deadline: deadlineAt(5) })   // 舊格式 none
  const b = await league(db, { deadline: deadlineAt(4) })   // 舊格式 draft_id
  const c = await league(db, { deadline: deadlineAt(3) })   // 舊鍵是別天 → 不擋
  const d = await league(db, { deadline: deadlineAt(2) })   // 舊鍵是別的事件 → 不擋
  const legacy = (l, mid, ev, day) => db.query(`insert into notifications (manager_id, league_id, kind, title, dedupe_key) values ($1, $2, 'draft', '舊', $3)`, [l.commissioner, l.leagueId, `offline-remind:${l.leagueId}:${mid}:${ev}:${isoDate(day)}`])
  await legacy(a, 'none', 'd-5', 0)
  await legacy(b, '11111111-1111-4111-8111-111111111111', 'd-4', 0)
  await legacy(c, 'none', 'd-3', -1)
  await legacy(d, 'none', 'd-3', 0)
  await run(db)
  assert.equal((await rows(db, a.leagueId)).length, 1, '只剩舊的那一則')
  assert.equal((await rows(db, b.leagueId)).length, 1)
  assert.equal((await rows(db, c.leagueId)).length, 2, '別天的舊鍵不擋今天')
  assert.equal((await rows(db, d.leagueId)).length, 2, '別的事件的舊鍵不擋')
  await db.close()
})

test('硬停止：當天只發一則「已不能送出」；之後不再發任何提醒（包含逾期第 2／4／6 天、期限前提醒）；開始計分日無法判讀也不發；沒有「仍可登錄」', async () => {
  const db = await setupDb()
  const today = await league(db, { deadline: deadlineAt(5), start: scoring(1) })      // 硬停止＝今天
  const pre = await league(db, { deadline: deadlineAt(4), start: scoring(2) })        // 硬停止＝明天
  const after2 = await league(db, { deadline: deadlineAt(-2), start: scoring(0) })    // 硬停止＝昨天，逾期第 2 天（以前會發「仍可登錄」）
  const after4 = await league(db, { deadline: deadlineAt(-4), start: scoring(-2) })   // 硬停止＝3 天前，逾期第 4 天
  const inconsistent = await league(db, { deadline: deadlineAt(3), start: scoring(0) }) // 期限在硬停止之後（資料不一致）：硬停止已過 → 不發
  const bad = await league(db, { deadline: deadlineAt(3), start: '下週' })
  const none = await league(db, { deadline: null, start: scoring(0) })
  await run(db)
  const t = await rows(db, today.leagueId)
  assert.equal(t.length, 1); assert.equal(eventOf(t[0].dedupe_key), 'hardstop'); assert.match(t[0].body, /不能再送出，請聯絡網站管理員/)
  assert.equal(eventOf((await rows(db, pre.leagueId))[0].dedupe_key), 'hardstop-1')
  for (const l of [after2, after4, inconsistent, bad, none]) assert.equal((await rows(db, l.leagueId)).length, 0)
  const all = (await db.query('select title, body, dedupe_key from notifications')).rows
  for (const n of all) {
    if (eventOf(n.dedupe_key) === 'hardstop') assert.doesNotMatch(n.body, /仍可登錄|請開始登錄|請完成並送出/)
  }
  await db.close()
})

test('開始計分日是不存在的日期（2027.2.30、2027.13.1、2030.0.0、2030.1.0、格式錯）：只略過那個聯盟，不使整批失敗，也不被悄悄轉成別的日期；正常聯盟照常收到', async () => {
  const db = await setupDb()
  const good = await league(db, { deadline: deadlineAt(5) })
  const bads = []
  for (const start of ['2027.2.30', '2027.13.1', '2030.0.0', '2030.1.0', '2030.2.31', 'bad-date']) bads.push(await league(db, { deadline: deadlineAt(5), start }))
  const sent = await run(db) // 不能丟例外（以前 2027.2.30 會 22008，整個交易回滾）
  assert.equal(sent, 1, '只有正常聯盟發出 1 則')
  assert.equal((await rows(db, good.leagueId)).length, 1)
  for (const [i, l] of bads.entries()) assert.equal((await rows(db, l.leagueId)).length, 0, `異常聯盟 #${i + 1}`)
  // 邊界：真的存在的日期（閏年 2028.2.29、月底 2027.2.28）不受影響，照常判讀（離硬停止很遠，期限前 5 天提醒）
  const leap = await league(db, { deadline: deadlineAt(5), start: scoring(400) })
  await run(db)
  assert.equal((await rows(db, leap.leagueId)).length, 1)
  await db.close()
})

test('migration：可重複套用；還原檔可還原成 3 天／1 天／當天版本（舊鍵含 draft_id）；還原後可重新套用', async () => {
  const db = await setupDb()
  await db.query(`insert into schema_migrations (version) values ('20270181_offline_draft_reminders') on conflict do nothing`)
  await db.exec(MIG); await db.exec(MIG) // 重複套用不出錯
  assert.ok((await db.query(`select 1 from schema_migrations where version = '20270184_offline_draft_reminders_daily'`)).rows.length === 1)
  const l5 = await league(db, { deadline: deadlineAt(5) })
  await run(db)
  assert.equal((await rows(db, l5.leagueId)).length, 1, '套用後期限前 5 天有提醒')
  await db.exec(ROLLBACK)
  assert.equal((await db.query(`select 1 from schema_migrations where version = '20270184_offline_draft_reminders_daily'`)).rows.length, 0)
  const l5b = await league(db, { deadline: deadlineAt(5) }); const l3 = await league(db, { deadline: deadlineAt(3) })
  await run(db)
  assert.equal((await rows(db, l5b.leagueId)).length, 0, '還原後期限前 5 天不提醒（舊版只有 3 天、1 天、當天）')
  const r3 = await rows(db, l3.leagueId)
  assert.equal(r3.length, 1); assert.match(r3[0].dedupe_key, new RegExp(`^offline-remind:${l3.leagueId}:none:d-3:`), '還原版的舊鍵含 none')
  await db.exec(MIG) // 還原後可重新套用
  const l4 = await league(db, { deadline: deadlineAt(4) })
  await run(db)
  assert.equal((await rows(db, l4.leagueId)).length, 1)
  await db.close()
})

test('migration 內容：前置檢查 20270181、只換函式不動排程、只給 service_role、不自動送出或刪草稿、登記', () => {
  assert.match(MIG, /raise exception '請先套用 20270181_offline_draft_reminders\.sql'/)
  assert.doesNotMatch(MIG, /cron\.schedule|cron\.unschedule/, '不動排程')
  assert.match(MIG, /grant execute on function public\.offline_draft_run_reminders\(\) to service_role/)
  assert.match(MIG, /values \('20270184_offline_draft_reminders_daily'\)/)
  assert.doesNotMatch(FN, /delete from|update league_offline|offline_draft_submit\(|offline_draft_discard\(/i, '不自動刪草稿、不自動送出')
  assert.doesNotMatch(FN, /前 3 天/, '註解與訊息沒有過期的「前 3 天」')
  assert.doesNotMatch(FN, /to_date\(/, '日期用 make_date 嚴格建立（to_date 會默默進位）')
  assert.match(ROLLBACK, /v_today = v_deadline - 3/); assert.doesNotMatch(ROLLBACK, /v_deadline - 7/)
})
