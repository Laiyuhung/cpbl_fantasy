// 測試用（#503 手動登錄選秀）：PGlite 上的聯盟、選秀相關資料表與種子資料。
// 欄位型別、NOT NULL、預設值、唯一約束照 supabase/baseline/00000000_baseline.sql 與之後的 migration（20270136、20270172 等）。
// 刻意省略：外鍵、RLS、廣播與推播觸發器、與選秀無關的欄位與資料表。
// draft_roster_layout 用簡化的替身（依 pick_number 全放 BN）：這裡驗證的是「呼叫它的流程」，排位規則有自己的測試。
// 測試資料只有隨機 UUID 與 ZZ 開頭的假名稱，沒有任何真實帳號或聯盟。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

/** 換行統一成 LF：Windows 上 git 可能把 SQL 取出成 CRLF（core.autocrlf），靜態比對用的固定字串都是 LF（#535 審查） */
export const normalizeEol = (text) => text.replace(/\r\n/g, '\n')
export const readRepo = (f) => normalizeEol(readFileSync(fileURLToPath(new URL(`../${f}`, import.meta.url)), 'utf8'))

export const LEAGUE_SCHEMA = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin;
create type public.league_status as enum ('pre-draft', 'post-draft & pre-season', 'drafting now', 'in season', 'playoffs', 'finished');
create table public.schema_migrations (version text primary key, applied_at timestamptz not null default now());
create table public.managers (manager_id uuid primary key default gen_random_uuid(), name text not null default 'ZZ');
create table public.league_settings (
  league_id uuid primary key default gen_random_uuid(),
  league_name text not null default 'ZZ 測試聯盟',
  draft_type text,
  live_draft_pick_time text,
  max_teams integer,
  post_draft_players_unfreeze_time text,
  roster_positions jsonb not null default '{"C": 1, "1B": 1, "BN": 2, "Minor": 1}'::jsonb,
  start_scoring_on text,
  playoffs_start text not null default '2027.8.1',
  scoring_type text not null default 'Head-to-Head',
  live_draft_time timestamptz,
  foreigner_on_team_limit integer,
  foreigner_active_limit integer,
  draft_order_type text not null default 'snake' check (draft_order_type in ('snake', 'linear', 'commissioner')),
  draft_order_decided_at timestamptz,
  updated_at timestamptz default timezone('utc'::text, now())
);
create table public.league_statuses (league_id uuid primary key, status public.league_status not null, updated_at timestamptz);
create table public.league_finalized_status (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null unique,
  updated_by uuid not null,
  update_time timestamptz not null default timezone('utc'::text, now())
);
create table public.league_members (
  league_id uuid not null,
  manager_id uuid not null,
  nickname text not null default 'ZZ',
  joined_at timestamptz default now(),
  role text not null default 'member' check (role in ('Commissioner', 'Co-Commissioner', 'member')),
  primary key (league_id, manager_id)
);
create table public.player_list (
  player_id uuid primary key default gen_random_uuid(),
  name text,
  team text,
  batter_or_pitcher text,
  available boolean default true,
  identity text default 'local' check (identity in ('local', 'foreigner'))
);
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
create table public.draft_queues (
  queue_id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  manager_id uuid not null,
  player_id uuid not null,
  rank_order integer,
  unique (league_id, manager_id, player_id)
);
create table public.league_schedule (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  week_number integer not null,
  week_type text not null,
  week_start date not null,
  week_end date not null,
  week_label text,
  unique (league_id, week_number)
);
create table public.league_player_ownership (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  player_id uuid not null,
  status text not null default 'FREE_AGENT',
  manager_id uuid,
  acquired_at timestamptz default timezone('utc'::text, now()),
  off_waiver date,
  constraint uniq_league_player_status unique (league_id, player_id)
);
create table public.league_roster_positions (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  manager_id uuid not null,
  player_id uuid not null,
  game_date date not null,
  position text not null,
  created_at timestamptz default timezone('utc'::text, now()),
  updated_at timestamptz default timezone('utc'::text, now()),
  constraint uniq_player_daily_position unique (league_id, player_id, game_date)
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
create table public.league_matchups (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  week_number integer not null,
  week_type text not null,
  start_date date not null,
  end_date date not null,
  manager_id_a uuid not null,
  manager_id_b uuid,
  created_at timestamptz default timezone('utc'::text, now())
);
create table public.league_playoff_seeds (id uuid primary key default gen_random_uuid(), league_id uuid not null, manager_id uuid not null, seed integer not null);
create table public.league_playoff_eliminated (id uuid primary key default gen_random_uuid(), league_id uuid not null, manager_id uuid not null, eliminated boolean not null default true);
create table public.league_draft_reset (id uuid primary key default gen_random_uuid(), league_id uuid, reset_reason text, reset_at timestamptz not null default now());

-- draft_roster_layout 的替身：依 pick_number 依序回傳該玩家選到的球員，全部放 BN（真正的排位規則見 20261206 與 tests/draft-layout*）
create function public.draft_roster_layout(p_league_id uuid, p_manager_id uuid)
returns table(player_id uuid, slot_label text) language sql stable as $$
  select dp.player_id, 'BN'::text from public.draft_picks dp
  where dp.league_id = p_league_id and dp.manager_id = p_manager_id and dp.player_id is not null
  order by dp.pick_number
$$;
`

/** 新的 PGlite，建好資料表，依序執行 sqlFiles（repo 內的相對路徑或 { sql } 物件）；初始化失敗會先關閉再丟出 */
export async function freshLeagueDb(sqlFiles = []) {
  const db = new PGlite()
  try {
    await db.exec(LEAGUE_SCHEMA)
    for (const f of sqlFiles) await db.exec(typeof f === 'string' ? readRepo(f) : f.sql)
    return db
  } catch (e) {
    await db.close().catch(() => {})
    throw e
  }
}

/** 登記 migration（模擬正式庫已套用前置的 migration） */
export const markApplied = (db, ...versions) => Promise.all(versions.map((v) => db.query('insert into schema_migrations (version) values ($1) on conflict do nothing', [v])))

export const uuid = async (db) => (await db.query('select gen_random_uuid() as id')).rows[0].id
export const uuids = async (db, n) => { const out = []; for (let i = 0; i < n; i++) out.push(await uuid(db)); return out }

/** 建 n 位球員；foreigners 位是外籍；unavailable 位標成不可選（排在最後） */
export async function seedPlayers(db, n, { foreigners = 0, unavailable = 0 } = {}) {
  const ids = []
  for (let i = 0; i < n; i++) {
    const { rows } = await db.query(
      `insert into player_list (name, team, identity, available) values ($1, 'ZZ', $2, $3) returning player_id`,
      [`ZZ 球員 ${i + 1}`, i < foreigners ? 'foreigner' : 'local', i < n - unavailable],
    )
    ids.push(rows[0].player_id)
  }
  return ids
}

/**
 * 建聯盟：設定、狀態、成員（第一位是 Commissioner）、可選的鎖定紀錄與賽程。
 * settings 會覆蓋 league_settings 的欄位；weeks 是例行賽週數（從 2027-03-29 起每週一筆）。
 */
export async function seedLeague(db, { teams = 4, status = 'pre-draft', finalized = true, settings = {}, weeks = 0 } = {}) {
  const members = await uuids(db, teams)
  for (const m of members) await db.query('insert into managers (manager_id, name) values ($1, $2)', [m, 'ZZ 玩家'])
  const cols = Object.keys(settings)
  const { rows } = await db.query(
    `insert into league_settings (${['league_name', ...cols].join(', ')}) values ($1${cols.map((_, i) => `, $${i + 2}`).join('')}) returning league_id`,
    ['ZZ 測試聯盟', ...cols.map((c) => (c === 'roster_positions' && typeof settings[c] !== 'string' ? JSON.stringify(settings[c]) : settings[c]))],
  )
  const leagueId = rows[0].league_id
  await db.query('insert into league_statuses (league_id, status) values ($1, $2)', [leagueId, status])
  for (const [i, m] of members.entries()) {
    await db.query(
      `insert into league_members (league_id, manager_id, nickname, joined_at, role) values ($1, $2, $3, now() - make_interval(days => $4), $5)`,
      [leagueId, m, `ZZ 隊 ${i + 1}`, teams - i, i === 0 ? 'Commissioner' : 'member'],
    )
  }
  if (finalized) await db.query('insert into league_finalized_status (league_id, updated_by) values ($1, $2)', [leagueId, members[0]])
  for (let w = 1; w <= weeks; w++) {
    await db.query(
      `insert into league_schedule (league_id, week_number, week_type, week_start, week_end) values ($1, $2, 'regular_season', date '2027-03-29' + ($2 - 1) * 7, date '2027-03-29' + ($2 - 1) * 7 + 6)`,
      [leagueId, w],
    )
  }
  return { leagueId, members, commissioner: members[0] }
}

/** S型籤表：第 1 輪依 managerOrder；playerIds 依 pick_number 填入（null＝還沒選）；pickedAgoMinutes 是選人時間 */
export async function seedPicks(db, leagueId, managerOrder, rounds, { playerIds = [], pickedAgoMinutes = 20 } = {}) {
  let pick = 1
  for (let r = 1; r <= rounds; r++) {
    const order = r % 2 === 1 ? managerOrder : [...managerOrder].reverse()
    for (const m of order) {
      const player = playerIds[pick - 1] ?? null
      await db.query(
        `insert into draft_picks (league_id, round_number, pick_number, manager_id, player_id, picked_at, is_auto_picked) values ($1, $2, $3, $4, $5, $6, false)`,
        [leagueId, r, pick, m, player, player ? new Date(Date.now() - pickedAgoMinutes * 60_000) : null],
      )
      pick++
    }
  }
}
