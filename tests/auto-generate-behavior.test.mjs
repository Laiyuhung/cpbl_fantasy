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

// 只建這兩支函式會讀寫的欄位；型別與鍵和正式庫相同（draft_picks 的唯一鍵、waiver_priority 的 on conflict 鍵）
const SCHEMA = `
create table public.league_settings (
  league_id uuid primary key,
  roster_positions jsonb not null,
  live_draft_time timestamptz,
  live_draft_pick_time text,
  draft_order_type text check (draft_order_type in ('snake', 'linear', 'commissioner')),
  draft_order_decided_at timestamptz
);
create table public.league_finalized_status (league_id uuid primary key, finalized_at timestamptz not null default now());
create table public.league_members (league_id uuid not null, manager_id uuid not null, joined_at timestamptz not null default now(), primary key (league_id, manager_id));
create table public.league_statuses (league_id uuid primary key, status text not null);
create table public.draft_picks (
  pick_id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  round_number int,
  pick_number int,
  manager_id uuid,
  player_id uuid,
  picked_at timestamptz,
  is_auto_picked boolean,
  deadline timestamptz,
  unique (league_id, pick_number)
);
create table public.waiver_priority (league_id uuid not null, manager_id uuid not null, rank int not null, updated_at timestamptz default now(), unique (league_id, manager_id));
create table public.league_draft_reset (id bigint generated always as identity primary key, league_id uuid not null, reset_reason text, created_at timestamptz not null default now());
create table public.schema_migrations (version text primary key);
`

async function freshDb() {
  const db = new PGlite()
  await db.exec(SCHEMA)
  await db.exec(MIGRATION)
  return db
}

const uuid = async (db) => (await db.query('select gen_random_uuid() as id')).rows[0].id
const uuids = async (db, n) => { const out = []; for (let i = 0; i < n; i++) out.push(await uuid(db)); return out }

/** 建一個「選秀前、名單已鎖定、還沒有籤表」的聯盟；members 依 joined_at 由早到晚 */
async function seedLeague(db, { type, teams, roster, draftIn = '1 hour', pickTime = '1 Minute', decidedAt = null }) {
  const leagueId = await uuid(db)
  const members = await uuids(db, teams)
  await db.query(
    `insert into league_settings (league_id, roster_positions, live_draft_time, live_draft_pick_time, draft_order_type, draft_order_decided_at)
     values ($1, $2::jsonb, now() + $3::interval, $4, $5, $6)`,
    [leagueId, JSON.stringify(roster), draftIn, pickTime, type, decidedAt],
  )
  await db.query('insert into league_finalized_status (league_id) values ($1)', [leagueId])
  await db.query(`insert into league_statuses (league_id, status) values ($1, 'pre-draft')`, [leagueId])
  for (const [i, m] of members.entries()) {
    await db.query(`insert into league_members (league_id, manager_id, joined_at) values ($1, $2, now() - make_interval(days => $3))`, [leagueId, m, teams - i])
  }
  return { leagueId, members }
}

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
    for (const type of ['snake', 'commissioner', 'linear', null]) {
      for (const teams of [2, 5, 6]) cases.push({ type, teams, ...(await seedLeague(db, { type, teams, roster: ROSTER })) })
    }
    await db.query('select public.auto_generate_draft_picks()')

    for (const { type, teams, leagueId, members } of cases) {
      const label = `${type ?? 'null（沒有設定＝snake）'}，${teams} 隊`
      const picks = await picksOf(db, leagueId)
      assert.equal(picks.length, teams * ROUNDS, `${label}：籤表筆數＝隊數×輪數`)
      assert.deepEqual(picks.map((p) => p.pick_number), picks.map((_, i) => i + 1), `${label}：pick_number 從 1 連續`)
      assert.deepEqual(picks.map((p) => p.round_number), picks.map((_, i) => Math.floor(i / teams) + 1), `${label}：round_number 正確`)

      const sequence = picks.map((p) => p.manager_id)
      const firstRound = sequence.slice(0, teams)
      assert.deepEqual([...firstRound].sort(), [...members].sort(), `${label}：第 1 輪是全部成員各一次`)
      assert.equal(validateDraftSequence({ sequence, members, rounds: ROUNDS }), '', `${label}：每輪每人恰好一次`)

      // 盟主決定在自動路徑一定還沒排（調整順位需要先有籤表）→ 預設 S型；null 當 snake
      const effective = type === 'linear' ? 'linear' : 'snake'
      assert.deepEqual(sequence, buildDraftSequence({ type: effective, managerOrder: firstRound, rounds: ROUNDS }), `${label}：與手動路徑逐順位相同`)
      for (let r = 2; r <= ROUNDS; r++) {
        const round = sequence.slice((r - 1) * teams, r * teams)
        const want = effective === 'snake' && r % 2 === 0 ? [...firstRound].reverse() : firstRound
        assert.deepEqual(round, want, `${label}：第 ${r} 輪${effective === 'snake' && r % 2 === 0 ? '反序' : '正序'}`)
      }

      // Waiver 初始順位：第 t 順位 → rank N-t+1（第 1 順位最後）
      const waiver = (await db.query('select manager_id, rank from waiver_priority where league_id = $1 order by rank', [leagueId])).rows
      assert.deepEqual(waiver.map((w) => w.manager_id), [...firstRound].reverse(), `${label}：Waiver 依第 1 輪倒序`)
      // 只有第 1 順位有 deadline、全部未選、不是自動選
      assert.ok(picks[0].deadline instanceof Date, `${label}：第 1 順位有 deadline`)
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

// ───────────── 2. 重置失敗的選秀：已有人選過的聯盟不得重置 ─────────────
/** 開始時間在 startedAgo 之前、已產生 2 輪籤表、有 Waiver 順位與「盟主已排」記錄的聯盟；picked 份順位已選 */
async function seedStartedDraft(db, { picked, startedAgo = '31 minutes', withPicks = true }) {
  const { leagueId, members } = await seedLeague(db, { type: 'commissioner', teams: 4, roster: { C: 1, BN: 1 }, draftIn: `-${startedAgo}`, decidedAt: '2026-12-01T00:00:00Z' })
  await db.query(`update league_statuses set status = 'drafting now' where league_id = $1`, [leagueId])
  if (withPicks) {
    const sequence = buildDraftSequence({ type: 'snake', managerOrder: members, rounds: 2 })
    for (const [i, m] of sequence.entries()) {
      const isPicked = i < picked
      await db.query(
        `insert into draft_picks (league_id, round_number, pick_number, manager_id, player_id, picked_at, is_auto_picked)
         values ($1, $2, $3, $4, $5, $6, false)`,
        [leagueId, Math.floor(i / 4) + 1, i + 1, m, isPicked ? await uuid(db) : null, isPicked ? new Date(Date.now() - 20 * 60_000) : null],
      )
    }
  }
  for (const [t, m] of members.entries()) await db.query('insert into waiver_priority (league_id, manager_id, rank) values ($1, $2, $3)', [leagueId, m, 4 - t])
  return leagueId
}

async function snapshot(db, leagueId) {
  const one = async (sql) => (await db.query(sql, [leagueId])).rows
  return {
    picks: await one('select round_number, pick_number, manager_id, player_id, picked_at from draft_picks where league_id = $1 order by pick_number'),
    waiver: await one('select manager_id, rank from waiver_priority where league_id = $1 order by rank'),
    finalized: (await one('select 1 from league_finalized_status where league_id = $1')).length,
    settings: (await one('select live_draft_time, draft_order_decided_at from league_settings where league_id = $1'))[0],
    status: (await one('select status from league_statuses where league_id = $1'))[0].status,
    resets: (await one('select reset_reason from league_draft_reset where league_id = $1')).length,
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

    await db.query('select public.fn_reset_failed_drafts()')

    for (const [label, leagueId] of [['部分已選', partly], ['全部已選', all]]) {
      const after = await snapshot(db, leagueId)
      assert.deepEqual(after, before[label === '部分已選' ? 'partly' : 'all'], `${label}：完全沒有被動到`)
      assert.equal(after.resets, 0, `${label}：沒有重置紀錄`)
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
      assert.equal(after.finalized, 0, `${label}：取消鎖定`)
      assert.equal(after.settings.live_draft_time, null, `${label}：選秀時間清空`)
      assert.equal(after.settings.draft_order_decided_at, null, `${label}：盟主已排記錄清空`)
      assert.equal(after.status, 'pre-draft', `${label}：狀態回 pre-draft`)
      assert.equal(after.resets, 1, `${label}：新增一筆重置紀錄`)
    }
    assert.deepEqual(await snapshot(db, tooEarly), earlyBefore, '開始未滿 30 分鐘：不重置')

    // 再跑一次：已重置的聯盟（live_draft_time 為 null）不會再被選到，不會多一筆紀錄
    await db.query('select public.fn_reset_failed_drafts()')
    assert.equal((await snapshot(db, none)).resets, 1)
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
