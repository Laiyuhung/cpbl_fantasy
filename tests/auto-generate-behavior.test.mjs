import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { buildDraftSequence, validateDraftSequence } from '../src/lib/shared/draftSequence.js'

// #526：自動產生籤表與重置失敗選秀的「行為」回歸測試（tests/auto-generate-order-type.test.mjs 是靜態檢查，抓不到下面兩種退化）。
//   1. S型／盟主決定（盟主未排）的偶數輪要反序：把反序分支的 manager_ids[team_count - t + 1] 改成 manager_ids[t]，靜態測試仍全過。
//   2. 已經有人選過的聯盟不得被重置：把 dp.picked_at IS NOT NULL 改成 IS NULL，靜態測試仍全過。
// 做法：在 PGlite（行程內的 PostgreSQL，不連任何外部資料庫）建立這兩支函式用到的最小資料表，
//   依序套用 repo 裡的 migration 原檔（20270174_auto_generate_order_type.sql、20270176_auto_generate_clear_stale_waiver.sql），
//   函式是最新的定義，再呼叫函式看結果。#532 的修正與還原（rollback）也在這裡驗證。
//   第 1 輪是隨機的，所以不寫死結果：以實際產生的第 1 輪為基準，和手動路徑的 buildDraftSequence 逐順位比對。
// 測試資料只有隨機 UUID，沒有任何真實帳號或聯盟。

const readRepo = (f) => readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8')
const MIGRATION = readRepo('supabase/migrations/20270174_auto_generate_order_type.sql')
// #532：自動產生前先清掉該聯盟殘留的 Waiver（auto_generate_draft_picks 的最新定義）
const MIGRATION_532 = readRepo('supabase/migrations/20270176_auto_generate_clear_stale_waiver.sql')
const ROLLBACK_532 = readRepo('supabase/rollbacks/rollback_auto_generate_clear_stale_waiver.sql')

// 只建這兩支函式會讀寫的資料表。欄位型別、NOT NULL、預設值、唯一約束照 supabase/baseline/00000000_baseline.sql 與之後的 migration：
//   · waiver_priority 有兩個唯一約束：(league_id, manager_id)（auto_generate 的 on conflict 鍵）與 uniq_league_rank (league_id, rank)
//     deferrable initially immediate（20270136_waiver_trade_settlement.sql 第 10～11 行；同一聯盟不能有兩人同一順位）。
//   · draft_order_type 是 not null default 'snake'（20270172）；league_statuses.status 是 league_status 列舉型別。
// 刻意省略（與這兩支函式的行為無關，或 PGlite 沒有對應的環境）：外鍵（league_settings、managers、player_list）、
//   廣播與通知觸發器、選秀時段檢查觸發器、RLS 與角色授權、與函式無關的欄位（nickname、role 等）。
//   draft_picks.pick_id 的預設值在正式庫是 uuid_generate_v4()，這裡用內建的 gen_random_uuid()（PGlite 沒有 uuid-ossp 擴充套件）。
//   所以這是「SQL 函式行為」的回歸測試，不是完整的 Supabase 整合驗收。
const SCHEMA = `
create type public.league_status as enum ('pre-draft', 'post-draft & pre-season', 'drafting now', 'in season', 'playoffs', 'finished');
create table public.league_settings (
  league_id uuid primary key,
  roster_positions jsonb not null,
  live_draft_time timestamptz,
  live_draft_pick_time text,
  draft_order_type text not null default 'snake' check (draft_order_type in ('snake', 'linear', 'commissioner')),
  draft_order_decided_at timestamptz
);
create table public.league_finalized_status (league_id uuid primary key, finalized_at timestamptz not null default now());
create table public.league_members (league_id uuid not null, manager_id uuid not null, joined_at timestamptz not null default now(), primary key (league_id, manager_id));
create table public.league_statuses (league_id uuid primary key, status public.league_status not null, updated_at timestamptz);
create table public.draft_picks (
  pick_id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  round_number integer not null,
  pick_number integer not null,
  manager_id uuid not null,
  player_id uuid,
  picked_at timestamptz,
  is_auto_picked boolean default false,
  deadline timestamptz,
  unique (league_id, pick_number)
);
create table public.waiver_priority (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  manager_id uuid not null,
  rank integer not null,
  created_at timestamptz default timezone('utc'::text, now()),
  updated_at timestamptz default timezone('utc'::text, now()),
  constraint uniq_league_manager_priority unique (league_id, manager_id),
  constraint uniq_league_rank unique (league_id, rank) deferrable initially immediate
);
create table public.league_draft_reset (id uuid primary key default gen_random_uuid(), league_id uuid, reset_reason text, reset_at timestamptz not null default now());
create table public.schema_migrations (version text primary key);
`

async function freshDb({ upTo532 = true } = {}) {
  const db = new PGlite()
  try {
    await db.exec(SCHEMA)
    await db.exec(MIGRATION)
    if (upTo532) await db.exec(MIGRATION_532)
    return db
  } catch (e) {
    await db.close().catch(() => {})
    throw e
  }
}

const uuid = async (db) => (await db.query('select gen_random_uuid() as id')).rows[0].id
const uuids = async (db, n) => { const out = []; for (let i = 0; i < n; i++) out.push(await uuid(db)); return out }

/** 建一個「選秀前、名單已鎖定、還沒有籤表」的聯盟；members 依 joined_at 由早到晚 */
/** type 不傳＝用欄位預設值（正式庫 draft_order_type 是 not null default 'snake'，不可能是 null） */
async function seedLeague(db, { type, teams, roster, draftIn = '1 hour', pickTime = '1 Minute', decidedAt = null }) {
  const leagueId = await uuid(db)
  const members = await uuids(db, teams)
  await db.query(
    `insert into league_settings (league_id, roster_positions, live_draft_time, live_draft_pick_time, draft_order_decided_at${type === undefined ? '' : ', draft_order_type'})
     values ($1, $2::jsonb, now() + $3::interval, $4, $5${type === undefined ? '' : ', $6'})`,
    [leagueId, JSON.stringify(roster), draftIn, pickTime, decidedAt, ...(type === undefined ? [] : [type])],
  )
  await db.query('insert into league_finalized_status (league_id) values ($1)', [leagueId])
  await db.query(`insert into league_statuses (league_id, status) values ($1, 'pre-draft')`, [leagueId])
  for (const [i, m] of members.entries()) {
    await db.query(`insert into league_members (league_id, manager_id, joined_at) values ($1, $2, now() - make_interval(days => $3))`, [leagueId, m, teams - i])
  }
  return { leagueId, members }
}

const liveDraftTime = async (db, leagueId) => (await db.query('select live_draft_time from league_settings where league_id = $1', [leagueId])).rows[0].live_draft_time
const waiverOf = async (db, leagueId) => (await db.query('select manager_id, rank, created_at, updated_at from waiver_priority where league_id = $1 order by rank', [leagueId])).rows

const picksOf = async (db, leagueId) => (await db.query(
  'select round_number, pick_number, manager_id, player_id, picked_at, deadline, is_auto_picked from draft_picks where league_id = $1 order by pick_number', [leagueId],
)).rows

// NA 格（新鍵 NA、舊鍵 Minor）不算選秀輪數：這組是 1+1+1+2 = 5 輪
const ROSTER = { C: 1, '1B': 1, SP: 1, BN: 2, Minor: 2, NA: 1 }
const ROUNDS = 5

// ───────────── 1. 順位方式：以實際第 1 輪為基準，和手動路徑逐順位比對 ─────────────
test('自動產生：snake、commissioner（盟主未排）偶數輪反序、奇數輪正序；linear 每輪正序；與 buildDraftSequence 逐順位相同', async () => {
  const db = await freshDb()
  try {
    const cases = []
    for (const type of ['snake', 'commissioner', 'linear', undefined]) {
      for (const teams of [2, 5, 6]) cases.push({ type, teams, ...(await seedLeague(db, { type, teams, roster: ROSTER })) })
    }
    await db.query('select public.auto_generate_draft_picks()')

    for (const { type, teams, leagueId, members } of cases) {
      const label = `${type ?? '未指定（欄位預設值 snake）'}，${teams} 隊`
      const picks = await picksOf(db, leagueId)
      assert.equal(picks.length, teams * ROUNDS, `${label}：籤表筆數＝隊數×輪數`)
      assert.deepEqual(picks.map((p) => p.pick_number), picks.map((_, i) => i + 1), `${label}：pick_number 從 1 連續`)
      assert.deepEqual(picks.map((p) => p.round_number), picks.map((_, i) => Math.floor(i / teams) + 1), `${label}：round_number 正確`)

      const sequence = picks.map((p) => p.manager_id)
      const firstRound = sequence.slice(0, teams)
      assert.deepEqual([...firstRound].sort(), [...members].sort(), `${label}：第 1 輪是全部成員各一次`)
      assert.equal(validateDraftSequence({ sequence, members, rounds: ROUNDS }), '', `${label}：每輪每人恰好一次`)

      // 盟主決定在自動路徑一定還沒排（調整順位需要先有籤表）→ 預設 S型；未指定＝欄位預設值 snake
      const effective = type === 'linear' ? 'linear' : 'snake'
      assert.deepEqual(sequence, buildDraftSequence({ type: effective, managerOrder: firstRound, rounds: ROUNDS }), `${label}：與手動路徑逐順位相同`)
      for (let r = 2; r <= ROUNDS; r++) {
        const round = sequence.slice((r - 1) * teams, r * teams)
        const want = effective === 'snake' && r % 2 === 0 ? [...firstRound].reverse() : firstRound
        assert.deepEqual(round, want, `${label}：第 ${r} 輪${effective === 'snake' && r % 2 === 0 ? '反序' : '正序'}`)
      }

      // Waiver 初始順位：第 t 順位 → rank N-t+1（第 1 順位最後），rank 剛好是 1..N
      const waiver = await waiverOf(db, leagueId)
      assert.deepEqual(waiver.map((w) => w.manager_id), [...firstRound].reverse(), `${label}：Waiver 依第 1 輪倒序`)
      assert.deepEqual(waiver.map((w) => w.rank), Array.from({ length: teams }, (_, i) => i + 1), `${label}：Waiver 順位是 1..N`)
      // 只有第 1 順位有 deadline（＝選秀開始時間 + 每順位時間 1 分鐘）、全部未選、不是自動選
      assert.equal(picks[0].deadline?.getTime(), (await liveDraftTime(db, leagueId)).getTime() + 60_000, `${label}：第 1 順位 deadline＝選秀開始＋60 秒`)
      assert.ok(picks.slice(1).every((p) => p.deadline === null), `${label}：其他順位沒有 deadline`)
      assert.ok(picks.every((p) => p.player_id === null && p.picked_at === null && p.is_auto_picked === false))
    }
  } finally {
    await db.close()
  }
})

test('自動產生：第 1 輪基準順序是隨機的（不固定先加入的人），每次產生都符合同一套規則', async () => {
  const db = await freshDb()
  try {
    const { leagueId, members } = await seedLeague(db, { type: 'snake', teams: 6, roster: ROSTER })
    const firsts = new Set()
    for (let i = 0; i < 30; i++) {
      // 重新產生前把籤表與 Waiver 一起清掉（等同重置後的狀態）；只清籤表會留下舊的 Waiver 順位，見「既有 Waiver 殘留」的測試
      await db.query('delete from waiver_priority where league_id = $1', [leagueId])
      await db.query('delete from draft_picks where league_id = $1', [leagueId])
      await db.query('select public.auto_generate_draft_picks()')
      const sequence = (await picksOf(db, leagueId)).map((p) => p.manager_id)
      assert.deepEqual(sequence, buildDraftSequence({ type: 'snake', managerOrder: sequence.slice(0, 6), rounds: ROUNDS }))
      firsts.add(sequence[0])
    }
    // 30 次都同一人的機率是 (1/6)^29，可視為不可能
    assert.ok(firsts.size > 1, '第 1 順位不能永遠是同一人')
    assert.ok(firsts.size <= members.length)
  } finally {
    await db.close()
  }
})

test('自動產生：已有籤表、選秀時間超過 12 小時或已過、名單未鎖定的聯盟都不產生', async () => {
  const db = await freshDb()
  try {
    const existing = await seedLeague(db, { type: 'snake', teams: 4, roster: ROSTER })
    await db.query(`insert into draft_picks (league_id, round_number, pick_number, manager_id, is_auto_picked) values ($1, 1, 1, $2, false)`, [existing.leagueId, existing.members[0]])
    const far = await seedLeague(db, { type: 'snake', teams: 4, roster: ROSTER, draftIn: '13 hours' })
    const past = await seedLeague(db, { type: 'snake', teams: 4, roster: ROSTER, draftIn: '-1 minute' })
    const unlocked = await seedLeague(db, { type: 'snake', teams: 4, roster: ROSTER })
    await db.query('delete from league_finalized_status where league_id = $1', [unlocked.leagueId])
    await db.query('select public.auto_generate_draft_picks()')
    assert.equal((await picksOf(db, existing.leagueId)).length, 1, '已有籤表：不重複產生')
    for (const l of [far, past, unlocked]) assert.equal((await picksOf(db, l.leagueId)).length, 0)
  } finally {
    await db.close()
  }
})

test('自動產生：第 1 順位 deadline＝選秀開始時間＋每順位時間（秒、分鐘兩種寫法；認不得的寫法預設 60 秒；沒有設定就不寫 deadline）', async () => {
  const db = await freshDb()
  try {
    const cases = [['30 Seconds', 30], ['2 Minutes', 120], ['1 Minute', 60], ['看不懂的設定', 60], [null, null]]
    const seeded = []
    for (const [pickTime, seconds] of cases) seeded.push({ pickTime, seconds, ...(await seedLeague(db, { type: 'snake', teams: 2, roster: ROSTER, pickTime })) })
    await db.query('select public.auto_generate_draft_picks()')
    for (const { pickTime, seconds, leagueId } of seeded) {
      const picks = await picksOf(db, leagueId)
      assert.equal(picks.length, 2 * ROUNDS, `${pickTime}：照樣產生籤表`)
      const want = seconds === null ? null : (await liveDraftTime(db, leagueId)).getTime() + seconds * 1000
      assert.equal(picks[0].deadline?.getTime() ?? null, want, `${pickTime}：第 1 順位 deadline`)
      assert.ok(picks.slice(1).every((p) => p.deadline === null), `${pickTime}：其他順位沒有 deadline`)
    }
  } finally {
    await db.close()
  }
})

test('自動產生：成員已有舊的 Waiver 列（不與 1..N 重疊）→ 先清掉再依本次第 1 輪倒序寫入 1..N，不保留舊列（#532）', async () => {
  const db = await freshDb()
  try {
    const { leagueId, members } = await seedLeague(db, { type: 'snake', teams: 4, roster: ROSTER })
    const old = new Date('2026-01-01T00:00:00Z')
    for (const [i, m] of members.entries()) {
      await db.query('insert into waiver_priority (league_id, manager_id, rank, created_at, updated_at) values ($1, $2, $3, $4, $4)', [leagueId, m, 101 + i, old])
    }
    const oldIds = (await db.query('select id from waiver_priority where league_id = $1', [leagueId])).rows.map((r) => r.id)
    await db.query('select public.auto_generate_draft_picks()')
    const firstRound = (await picksOf(db, leagueId)).slice(0, 4).map((p) => p.manager_id)
    const waiver = await waiverOf(db, leagueId)
    assert.deepEqual(waiver.map((w) => w.manager_id), [...firstRound].reverse(), 'Waiver 依本次第 1 輪倒序')
    assert.deepEqual(waiver.map((w) => w.rank), [1, 2, 3, 4], '舊順位（101 起）不保留，只有 1..N')
    assert.ok(waiver.every((w) => w.created_at > old && w.updated_at > old), '是新寫入的列')
    const newIds = (await db.query('select id from waiver_priority where league_id = $1', [leagueId])).rows.map((r) => r.id)
    assert.equal(newIds.filter((id) => oldIds.includes(id)).length, 0, '舊列已刪除')
  } finally {
    await db.close()
  }
})

// #532：還沒有籤表、但 waiver_priority 殘留著與新順位 1..N 重疊的列時，20270174 的定義會撞上 uniq_league_rank（initially immediate），
//   整個呼叫以 23505 失敗，同一輪的其他聯盟也一起回滾。20270176 在寫 Waiver 前先刪掉該聯盟的殘留列。
async function seedStaleWaiverLeagues(db) {
  // ① 已不在聯盟的人占著第 1 順位
  const ghostLeague = await seedLeague(db, { type: 'snake', teams: 4, roster: ROSTER })
  const ghost = await uuid(db)
  await db.query('insert into waiver_priority (league_id, manager_id, rank) values ($1, $2, 1)', [ghostLeague.leagueId, ghost])
  // ② 現有成員占著 1..N（第 1 個 upsert 要把某人改成 N，而 N 已被另一人占著；4 人時只有 1/24 的機率剛好不衝突，所以另外加 ①）
  const swapped = await seedLeague(db, { type: 'snake', teams: 4, roster: ROSTER })
  for (const [i, m] of swapped.members.entries()) await db.query('insert into waiver_priority (league_id, manager_id, rank) values ($1, $2, $3)', [swapped.leagueId, m, i + 1])
  // ③ 沒有殘留的正常聯盟
  const healthy = await seedLeague(db, { type: 'linear', teams: 4, roster: ROSTER })
  return { ghostLeague, ghost, swapped, healthy }
}

test('#532：沒有籤表但殘留重疊的 Waiver 列（已不在聯盟的人、現有成員的舊順位）→ 照常產生，Waiver 只剩現有成員的 1..N；同一輪的正常聯盟不受影響', async () => {
  const db = await freshDb()
  try {
    const { ghostLeague, ghost, swapped, healthy } = await seedStaleWaiverLeagues(db)
    // 對照：已經有籤表與 Waiver 的聯盟（不會被選到），清除只能碰「這一輪要產生的聯盟」
    const drafted = await seedLeague(db, { type: 'snake', teams: 4, roster: ROSTER })
    await db.query(`insert into draft_picks (league_id, round_number, pick_number, manager_id) values ($1, 1, 1, $2)`, [drafted.leagueId, drafted.members[0]])
    for (const [i, m] of drafted.members.entries()) await db.query('insert into waiver_priority (league_id, manager_id, rank) values ($1, $2, $3)', [drafted.leagueId, m, i + 1])
    const draftedWaiver = await waiverOf(db, drafted.leagueId)
    await db.query('select public.auto_generate_draft_picks()')
    assert.deepEqual(await waiverOf(db, drafted.leagueId), draftedWaiver, '已有籤表的聯盟：Waiver 完全不變')
    for (const [label, l] of [['已不在聯盟的人占第 1 順位', ghostLeague], ['成員的舊順位', swapped], ['正常聯盟', healthy]]) {
      const picks = await picksOf(db, l.leagueId)
      assert.equal(picks.length, 4 * ROUNDS, `${label}：有籤表`)
      const firstRound = picks.slice(0, 4).map((p) => p.manager_id)
      const waiver = await waiverOf(db, l.leagueId)
      assert.deepEqual(waiver.map((w) => w.manager_id), [...firstRound].reverse(), `${label}：Waiver 依本次第 1 輪倒序`)
      assert.deepEqual(waiver.map((w) => w.rank), [1, 2, 3, 4], `${label}：Waiver 是 1..N`)
    }
    assert.ok(!(await waiverOf(db, ghostLeague.leagueId)).some((w) => w.manager_id === ghost), '不在聯盟的人的殘留列被刪掉')
    // 已有籤表的聯盟不會被選到，Waiver 不會被這次的清除碰到
    const waiverBefore = await waiverOf(db, healthy.leagueId)
    await db.query('select public.auto_generate_draft_picks()')
    assert.deepEqual(await waiverOf(db, healthy.leagueId), waiverBefore, '再跑一次：已有籤表的聯盟 Waiver 不變')
  } finally {
    await db.close()
  }
})

test('#532 修正前（只套用 20270174）：同樣的殘留會以 23505 失敗、整個呼叫回滾，同一輪所有聯盟都沒有籤表', async () => {
  const db = await freshDb({ upTo532: false })
  try {
    const { ghostLeague, ghost, healthy } = await seedStaleWaiverLeagues(db)
    await assert.rejects(db.query('select public.auto_generate_draft_picks()'), (e) => e.code === '23505' && /uniq_league_rank/.test(e.message))
    for (const l of [ghostLeague, healthy]) assert.equal((await picksOf(db, l.leagueId)).length, 0, '沒有留下半份籤表')
    assert.deepEqual((await waiverOf(db, ghostLeague.leagueId)).map((w) => [w.manager_id, w.rank]), [[ghost, 1]], 'Waiver 維持原狀')
  } finally {
    await db.close()
  }
})

const fnDef = async (db) => (await db.query(`select pg_get_functiondef('public.auto_generate_draft_picks()'::regprocedure) as d`)).rows[0].d
const registered = async (db) => (await db.query('select version from schema_migrations order by version')).rows.map((r) => r.version)

test('#532 migration：沒套用 20270174 時明確報錯；可重複套用；rollback 還原成 20270174 的定義（連跑兩次也可以），之後可再套用', async () => {
  // 前置檢查：只有資料表、沒有 20270174
  const bare = new PGlite()
  try {
    await bare.exec(SCHEMA)
    await assert.rejects(bare.exec(MIGRATION_532), /請先套用 20270174_auto_generate_order_type\.sql/)
    assert.deepEqual(await registered(bare), [], '沒有登記')
  } finally {
    await bare.close()
  }

  const ref = await freshDb({ upTo532: false })
  const db = await freshDb()
  try {
    const def174 = await fnDef(ref)
    await db.exec(MIGRATION_532)
    assert.deepEqual(await registered(db), ['20270174_auto_generate_order_type', '20270176_auto_generate_clear_stale_waiver'], '重複套用：登記仍各一筆')
    const def176 = await fnDef(db)
    assert.notEqual(def176, def174)
    assert.match(def176, /DELETE FROM waiver_priority WHERE league_id = target_league\.league_id;/)
    assert.match(def176, /SECURITY DEFINER/)
    assert.match(def176, /SET search_path TO 'public', 'pg_temp'/)

    await db.exec(ROLLBACK_532)
    await db.exec(ROLLBACK_532)
    assert.equal(await fnDef(db), def174, 'rollback 後與 20270174 的定義逐字相同')
    assert.deepEqual(await registered(db), ['20270174_auto_generate_order_type'], 'rollback 刪掉登記')
    const { healthy } = await seedStaleWaiverLeagues(db)
    await assert.rejects(db.query('select public.auto_generate_draft_picks()'), (e) => e.code === '23505', 'rollback 後問題回來（證明還原的是舊行為）')
    assert.equal((await picksOf(db, healthy.leagueId)).length, 0)

    await db.exec(MIGRATION_532)
    assert.equal(await fnDef(db), def176, '再套用：回到修正後的定義')
    await db.query('select public.auto_generate_draft_picks()')
    assert.equal((await picksOf(db, healthy.leagueId)).length, 4 * ROUNDS, '再套用後照常產生')
  } finally {
    await ref.close()
    await db.close()
  }
})

// ───────────── 2. 重置失敗的選秀：已有人選過的聯盟不得重置 ─────────────
/**
 * 開始時間在 startedAgo 之前、已產生 2 輪籤表、有 Waiver 順位與「盟主已排」記錄的聯盟；前 picked 個順位已選。
 * 已選的順位交錯設成手動／自動選人，下一個要選的順位有 deadline；Waiver 的 created_at／updated_at 設成過去的時間，
 * 這樣「完全沒有被動到」的快照才比得出 is_auto_picked、deadline、updated_at 被偷偷改掉的情況。
 */
async function seedStartedDraft(db, { picked, startedAgo = '31 minutes', withPicks = true }) {
  const { leagueId, members } = await seedLeague(db, { type: 'commissioner', teams: 4, roster: { C: 1, BN: 1 }, draftIn: `-${startedAgo}`, decidedAt: '2026-12-01T00:00:00Z' })
  await db.query(`update league_statuses set status = 'drafting now' where league_id = $1`, [leagueId])
  if (withPicks) {
    const sequence = buildDraftSequence({ type: 'snake', managerOrder: members, rounds: 2 })
    for (const [i, m] of sequence.entries()) {
      const isPicked = i < picked
      await db.query(
        `insert into draft_picks (league_id, round_number, pick_number, manager_id, player_id, picked_at, is_auto_picked, deadline)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          leagueId, Math.floor(i / 4) + 1, i + 1, m,
          isPicked ? await uuid(db) : null,
          isPicked ? new Date(Date.now() - 20 * 60_000) : null,
          isPicked && i % 2 === 1,
          isPicked || i === picked ? new Date(Date.now() + (i - picked + 1) * 60_000) : null,
        ],
      )
    }
  }
  const old = new Date('2026-12-01T00:00:00Z')
  for (const [t, m] of members.entries()) {
    await db.query('insert into waiver_priority (league_id, manager_id, rank, created_at, updated_at) values ($1, $2, $3, $4, $4)', [leagueId, m, 4 - t, old])
  }
  return leagueId
}

/** 一個聯盟在這兩支函式會碰到的所有資料（籤表、Waiver、鎖定、設定、狀態、重置紀錄），全部欄位 */
async function snapshot(db, leagueId) {
  const one = async (sql) => (await db.query(sql, [leagueId])).rows
  return {
    picks: await one('select pick_id, round_number, pick_number, manager_id, player_id, picked_at, is_auto_picked, deadline from draft_picks where league_id = $1 order by pick_number'),
    waiver: await one('select id, manager_id, rank, created_at, updated_at from waiver_priority where league_id = $1 order by rank'),
    finalized: await one('select league_id, finalized_at from league_finalized_status where league_id = $1'),
    settings: (await one('select live_draft_time, live_draft_pick_time, draft_order_type, draft_order_decided_at from league_settings where league_id = $1'))[0],
    status: (await one('select status from league_statuses where league_id = $1'))[0].status,
    resets: await one('select id, reset_reason, reset_at from league_draft_reset where league_id = $1 order by reset_at'),
  }
}

test('重置失敗的選秀：開始已超過 31 分鐘，「部分已選」與「全部已選」都保留籤表、Waiver、鎖定、選秀時間、盟主已排，且不新增重置紀錄', async () => {
  const db = await freshDb()
  try {
    const partly = await seedStartedDraft(db, { picked: 3 })
    const all = await seedStartedDraft(db, { picked: 8 })
    const before = { partly: await snapshot(db, partly), all: await snapshot(db, all) }
    assert.equal(before.all.picks.filter((p) => p.player_id).length, 8, '前提：全部 8 個順位都已選')
    assert.equal(before.partly.picks.filter((p) => p.player_id).length, 3, '前提：8 個順位只選了 3 個')
    assert.ok(before.partly.settings.live_draft_time && before.partly.settings.draft_order_decided_at)
    assert.ok(before.partly.picks.some((p) => p.is_auto_picked) && before.partly.picks.some((p) => p.player_id && !p.is_auto_picked), '前提：已選的順位有手動也有自動')
    assert.equal(before.partly.picks.filter((p) => p.deadline).length, 4, '前提：已選的 3 個與下一個順位有 deadline')
    assert.equal(before.partly.finalized.length, 1)

    await db.query('select public.fn_reset_failed_drafts()')

    for (const [label, leagueId] of [['部分已選', partly], ['全部已選', all]]) {
      const after = await snapshot(db, leagueId)
      assert.deepEqual(after, before[label === '部分已選' ? 'partly' : 'all'], `${label}：完全沒有被動到`)
      assert.deepEqual(after.resets, [], `${label}：沒有重置紀錄`)
      assert.equal(after.status, 'drafting now')
    }
  } finally {
    await db.close()
  }
})

test('重置失敗的選秀（對照組）：有籤表但一個都沒選、或根本沒有籤表 → 清籤表、Waiver、鎖定、選秀時間與盟主已排，狀態回 pre-draft，各新增一筆重置紀錄；未滿 30 分鐘的不動', async () => {
  const db = await freshDb()
  try {
    const none = await seedStartedDraft(db, { picked: 0 })
    const noPicks = await seedStartedDraft(db, { picked: 0, withPicks: false })
    const tooEarly = await seedStartedDraft(db, { picked: 0, startedAgo: '29 minutes' })
    const earlyBefore = await snapshot(db, tooEarly)
    assert.equal((await snapshot(db, none)).picks.length, 8, '前提：有 8 個空的順位')

    await db.query('select public.fn_reset_failed_drafts()')

    for (const [label, leagueId] of [['有籤表但沒人選', none], ['沒有籤表', noPicks]]) {
      const after = await snapshot(db, leagueId)
      assert.deepEqual(after.picks, [], `${label}：籤表刪除`)
      assert.deepEqual(after.waiver, [], `${label}：Waiver 順位刪除`)
      assert.deepEqual(after.finalized, [], `${label}：取消鎖定`)
      assert.equal(after.settings.live_draft_time, null, `${label}：選秀時間清空`)
      assert.equal(after.settings.draft_order_decided_at, null, `${label}：盟主已排記錄清空`)
      assert.equal(after.status, 'pre-draft', `${label}：狀態回 pre-draft`)
      assert.equal(after.resets.length, 1, `${label}：新增一筆重置紀錄`)
      assert.equal(after.settings.live_draft_pick_time, '1 Minute', `${label}：其他設定不動`)
      assert.equal(after.settings.draft_order_type, 'commissioner', `${label}：順位方式不動`)
    }
    assert.deepEqual(await snapshot(db, tooEarly), earlyBefore, '開始未滿 30 分鐘：不重置')

    // 再跑一次：已重置的聯盟（live_draft_time 為 null）不會再被選到；三個聯盟的所有資料都和第一次執行後完全相同
    const afterFirst = { none: await snapshot(db, none), noPicks: await snapshot(db, noPicks), tooEarly: await snapshot(db, tooEarly) }
    await db.query('select public.fn_reset_failed_drafts()')
    assert.deepEqual({ none: await snapshot(db, none), noPicks: await snapshot(db, noPicks), tooEarly: await snapshot(db, tooEarly) }, afterFirst, '第二次執行：全部不變')
  } finally {
    await db.close()
  }
})

test('20270174 可重複套用：同一個資料庫再套一次，登記仍只有一筆，函式行為不變（20270176 的重複套用與還原見上面的 #532 測試）', async () => {
  const db = await freshDb({ upTo532: false })
  try {
    await db.exec(MIGRATION)
    assert.deepEqual((await db.query('select version from schema_migrations')).rows, [{ version: '20270174_auto_generate_order_type' }])
    const { leagueId } = await seedLeague(db, { type: 'linear', teams: 3, roster: ROSTER })
    await db.query('select public.auto_generate_draft_picks()')
    const sequence = (await picksOf(db, leagueId)).map((p) => p.manager_id)
    assert.deepEqual(sequence, buildDraftSequence({ type: 'linear', managerOrder: sequence.slice(0, 3), rounds: ROUNDS }))
  } finally {
    await db.close()
  }
})

test('#532 migration 檔：函式本體與 20270174 只差 4a-0 段（先刪殘留 Waiver）；rollback 的本體與 20270174 逐字相同；不含 grant／revoke', () => {
  const body = (src) => {
    const a = src.indexOf('CREATE OR REPLACE FUNCTION public.auto_generate_draft_picks(')
    assert.ok(a >= 0)
    return src.slice(a, src.indexOf('END;$function$;', a)).replace(/\r\n/g, '\n')
  }
  const b174 = body(MIGRATION)
  const b176 = body(MIGRATION_532)
  const block = b176.slice(b176.indexOf('        -- 4a-0.'), b176.indexOf('        -- 【新增】 4a.'))
  assert.match(block, /^ {8}-- 4a-0\. [\s\S]*\n {8}DELETE FROM waiver_priority WHERE league_id = target_league\.league_id;\n\n {8}-{71}\n$/)
  assert.equal(b176.replace(block, ''), b174, '除了 4a-0 段，其他逐字相同')
  assert.equal(body(ROLLBACK_532), b174, 'rollback 還原成 20270174 的定義')
  assert.ok(MIGRATION_532.indexOf('DELETE FROM waiver_priority') < MIGRATION_532.indexOf('INSERT INTO waiver_priority'), '先刪再寫')
  for (const src of [MIGRATION_532, ROLLBACK_532]) assert.doesNotMatch(src.replace(/--[^\n]*/g, ''), /\b(grant|revoke)\b/i, '授權不變')
  assert.match(ROLLBACK_532, /delete from public\.schema_migrations where version = '20270176_auto_generate_clear_stale_waiver';/)
  assert.match(MIGRATION_532, /insert into public\.schema_migrations \(version\) values \('20270176_auto_generate_clear_stale_waiver'\) on conflict do nothing;/)
})
