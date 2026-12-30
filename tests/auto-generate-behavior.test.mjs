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
//   直接套用 repo 裡的 migration 檔（supabase/migrations/20270174_auto_generate_order_type.sql），再呼叫函式看結果。
//   第 1 輪是隨機的，所以不寫死結果：以實際產生的第 1 輪為基準，和手動路徑的 buildDraftSequence 逐順位比對。
// 測試資料只有隨機 UUID，沒有任何真實帳號或聯盟。

const MIGRATION = readFileSync(fileURLToPath(new URL('../supabase/migrations/20270174_auto_generate_order_type.sql', import.meta.url)), 'utf8')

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

async function freshDb() {
  const db = new PGlite()
  try {
    await db.exec(SCHEMA)
    await db.exec(MIGRATION)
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

test('自動產生：成員已有 Waiver 列（順位不與 1..N 重疊）→ 走 on conflict 更新：同一列改成新的 1..N、updated_at 更新、id 與 created_at 不變', async () => {
  const db = await freshDb()
  try {
    const { leagueId, members } = await seedLeague(db, { type: 'snake', teams: 4, roster: ROSTER })
    const old = new Date('2026-01-01T00:00:00Z')
    for (const [i, m] of members.entries()) {
      await db.query('insert into waiver_priority (league_id, manager_id, rank, created_at, updated_at) values ($1, $2, $3, $4, $4)', [leagueId, m, 101 + i, old])
    }
    const ids = Object.fromEntries((await db.query('select manager_id, id from waiver_priority where league_id = $1', [leagueId])).rows.map((r) => [r.manager_id, r.id]))
    await db.query('select public.auto_generate_draft_picks()')
    const firstRound = (await picksOf(db, leagueId)).slice(0, 4).map((p) => p.manager_id)
    const waiver = await waiverOf(db, leagueId)
    assert.deepEqual(waiver.map((w) => w.manager_id), [...firstRound].reverse(), 'Waiver 依本次第 1 輪倒序')
    assert.deepEqual(waiver.map((w) => w.rank), [1, 2, 3, 4], '舊順位（101 起）全部被改成 1..N')
    assert.ok(waiver.every((w) => w.updated_at > old), 'updated_at 更新')
    assert.ok(waiver.every((w) => w.created_at.getTime() === old.getTime()), 'created_at 不變（是更新，不是刪掉重建）')
    const after = Object.fromEntries((await db.query('select manager_id, id from waiver_priority where league_id = $1', [leagueId])).rows.map((r) => [r.manager_id, r.id]))
    assert.deepEqual(after, ids, '同一列（id 不變），沒有多出列')
  } finally {
    await db.close()
  }
})

// 已知問題（不在本 PR 修；正式 SQL 不改）：還沒有籤表、但 waiver_priority 殘留著「與新順位 1..N 重疊」的列時，
//   逐筆 upsert 會撞上 uniq_league_rank（deferrable initially immediate，函式沒有延後檢查），整個呼叫失敗。
//   而 auto_generate_draft_picks() 一次處理所有符合條件的聯盟、在同一個交易裡，所以一個聯盟出錯，同一輪的其他聯盟也都不會產生。
//   repo 內寫入 waiver_priority 的路徑（本函式、update_league_lifecycle 選秀結束段、transfer_league_manager、Waiver 處理）
//   都發生在已有籤表或選秀結束之後，而唯一會刪籤表的 fn_reset_failed_drafts 會一起刪 Waiver，正常操作目前找不到進入這個狀態的路徑。
//   這個測試固定目前的行為（失敗、不留下半份資料）；之後若修正 SQL，請一併改這個測試。
test('已知問題：沒有籤表但殘留重疊的 Waiver 列（例如已不在聯盟的人占著第 1 順位）→ 呼叫以 23505 失敗，整個交易回滾，同一輪其他聯盟也不會產生', async () => {
  const db = await freshDb()
  try {
    const stale = await seedLeague(db, { type: 'snake', teams: 4, roster: ROSTER })
    const ghost = await uuid(db)
    await db.query('insert into waiver_priority (league_id, manager_id, rank) values ($1, $2, 1)', [stale.leagueId, ghost])
    const healthy = await seedLeague(db, { type: 'linear', teams: 4, roster: ROSTER })
    await assert.rejects(db.query('select public.auto_generate_draft_picks()'), (e) => e.code === '23505' && /uniq_league_rank/.test(e.message))
    for (const l of [stale, healthy]) assert.equal((await picksOf(db, l.leagueId)).length, 0, '沒有留下半份籤表')
    assert.deepEqual((await waiverOf(db, stale.leagueId)).map((w) => [w.manager_id, w.rank]), [[ghost, 1]], 'Waiver 維持原狀')
    assert.deepEqual(await waiverOf(db, healthy.leagueId), [])
  } finally {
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

test('migration 可重複套用：同一個資料庫再套一次，登記仍只有一筆，函式行為不變', async () => {
  const db = await freshDb()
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
