// 測試用（#503 手動登錄選秀 P3）：PGlite 上套用到 20270180 為止的資料庫。
// 20270178 之前的函式用各自 migration 檔裡的定義（只取函式本體，前置條件以登記版本模擬），20270178～20270180 照原樣整份執行。
// 另外補上 transfer_league_manager 會用到、聯盟夾具沒有的四張表、league_matchups.winner_manager_id 與移轉請求表（只留它會讀寫的欄位）。
import { freshLeagueDb, readRepo, markApplied } from './pglite-league-fixture.mjs'

export function extractFn(text, name) {
  const m = new RegExp(`create or replace function public\\.${name}\\(`, 'i').exec(text)
  if (!m) throw new Error(`找不到 ${name}`)
  const rest = text.slice(m.index)
  const e = /^(\$\$;|END;\$function\$;)$/m.exec(rest)
  return rest.slice(0, e.index + e[0].length)
}
export const fromFile = (f, name) => extractFn(readRepo(`supabase/migrations/${f}`), name)

export const MIG_TABLES = readRepo('supabase/migrations/20270179_offline_draft_tables.sql')
export const MIG_FUNCS = readRepo('supabase/migrations/20270180_offline_draft_functions.sql')
export const RB_TABLES = readRepo('supabase/rollbacks/rollback_offline_draft_tables.sql')
export const RB_FUNCS = readRepo('supabase/rollbacks/rollback_offline_draft_functions.sql')
export const MIG_P2 = readRepo('supabase/migrations/20270178_manual_draft_settings.sql')

const EXTRA_TABLES = `
create table public.transactions (id uuid primary key default gen_random_uuid(), league_id uuid not null, manager_id uuid);
create table public.waiver_claims (id uuid primary key default gen_random_uuid(), league_id uuid not null, manager_id uuid);
create table public.draft_roster_assignments (id uuid primary key default gen_random_uuid(), league_id uuid not null, manager_id uuid);
create table public.watched_players (id uuid primary key default gen_random_uuid(), league_id uuid not null, manager_id uuid);
alter table public.league_matchups add column winner_manager_id uuid;
create table public.league_transfer_requests (
  id uuid primary key default gen_random_uuid(),
  league_id uuid not null,
  old_manager_id uuid not null,
  new_manager_id uuid not null,
  requested_by uuid,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'cancelled', 'expired', 'failed')),
  failure_reason text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  responded_at timestamptz
);
-- draft_choose_player（tick 逾時自動選人）會讀的東西：選擇的統計項目、加權表、球員排名的 view。
-- view 做成空的 → 沒有排名資料，函式走「隨機選一位可選的」那條路（仍然是真的函式、真的鎖）。
alter table public.league_settings add column batter_stat_categories text[], add column pitcher_stat_categories text[];
create table public.league_stat_category_weights (league_id uuid not null, category_type text not null, category_name text not null, weight numeric not null default 1);
create view public.v_batting_scoring as select null::uuid as player_id, null::text as time_window where false;
create view public.v_pitching_scoring as select null::uuid as player_id, null::text as time_window where false;
`

export const BEFORE_P3 = [
  { sql: EXTRA_TABLES },
  ...[
    ['20261118_draft_realtime_and_autopick.sql', 'draft_pick_duration_seconds'],
    ['20261206_draft_autopick_2026.sql', 'draft_choose_player'], // draft_tick_league 自動選人會呼叫（#551 審查：少了它 tick 逾時那條路徑會爆 function does not exist）
    ['20270172_draft_order_types.sql', 'draft_init'],
    ['20270173_draft_reorder_changed.sql', 'draft_reorder'],
    ['20270126_draft_functions.sql', 'draft_make_pick'],
    ['20261120_draft_autopick_unconditional.sql', 'draft_tick_league'],
    ['20270176_auto_generate_clear_stale_waiver.sql', 'auto_generate_draft_picks'],
    ['20270177_finish_draft_function.sql', 'finish_draft_for_league'],
    ['20270127_transfer_league_manager.sql', 'transfer_league_manager'],
    ['20270155_league_transfer_requests.sql', 'accept_league_transfer_request'],
  ].map(([f, n]) => ({ sql: fromFile(f, n) })),
]

/** 套用到 20270178 為止（P3 之前）的資料庫 */
export async function dbBeforeP3() {
  const db = await freshLeagueDb(BEFORE_P3)
  await markApplied(db, '20270177_finish_draft_function', '20270176_auto_generate_clear_stale_waiver', '20270173_draft_reorder_changed', '20270127_transfer_league_manager', '20270155_league_transfer_requests')
  await db.exec(MIG_P2)
  return db
}

/** 套用到 20270180 為止的資料庫 */
export async function dbP3() {
  const db = await dbBeforeP3()
  await db.exec(MIG_TABLES)
  await db.exec(MIG_FUNCS)
  return db
}

export const rpc = async (db, sql, params = []) => (await db.query(sql, params)).rows[0]?.r

/** 手動登錄聯盟的預設設定：每隊 3 人（C、BN×2；NA 不算），開始計分日很遠 */
export const manualSettings = (extra = {}) => ({
  draft_type: 'Manual Entry',
  roster_positions: { C: 1, BN: 2, NA: 1 },
  start_scoring_on: '2030.3.28',
  post_draft_players_unfreeze_time: '1 day',
  foreigner_active_limit: 2,
  foreigner_on_team_limit: 3,
  ...extra,
})
