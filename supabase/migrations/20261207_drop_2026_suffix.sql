-- 把「2026」後綴從會存放跨球季資料的 4 張表拿掉（2027 起的原始數據也寫在這些表，名字不該再寫 2026）：
--   batting_stats_2026      → batting_stats
--   pitching_stats_2026     → pitching_stats
--   stats_entry_log_2026    → stats_entry_log      （序列 stats_entry_log_2026_id_seq → stats_entry_log_id_seq）
--   transactions_2026       → transactions
-- 不動的：
--   · cpbl_schedule_2026：2026 賽程還在舊表，2027 起在 cpbl_schedule（程式用 src/lib/cpblScheduleTables.js 分流）。要合併需要先決定
--     模擬賽程（2026-12 之後）的 season 與 game_no，另案處理。
--   · real_life_player_status_2026、real_life_transactions_2026、season_start_major_2026、season_start_registration_2026：
--     是 2026 球季的封存，程式早就改讀沒有後綴的新表（20261129 建立），沒有任何功能在用舊的。
-- 做法與安全措施：
--   1. ALTER TABLE ... RENAME 只改名稱、不搬資料；視圖／物化視圖用物件 ID 記住來源表，改名後自動跟著走（不用重建）。
--   2. 函式 process_accepted_trades、process_daily_waivers、sim_season_advance 裡寫死的舊表名，用 pg_get_functiondef 取出、
--      只替換這 4 個表名、再 CREATE OR REPLACE（cpbl_backfill_tick 只用賽程表，內容不會變）。
--   3. 為了「先跑 SQL、再部署程式」的空窗期，舊名稱各留一個相容視圖（可讀可寫、security_invoker、只給 service_role），
--      舊版程式不會壞。程式部署完成後，執行 20261208_drop_2026_compat_views.sql 把它們刪掉。
--   4. 索引與限制名稱中帶 2026 的一併改名（兩張的 PK 名稱 batting_stats_2026_pkey／pitching_stats_2026_pkey 因為 batting_stats_pkey／
--      pitching_stats_pkey 已被 2025 舊表的索引占用，維持原名，只是名稱好看與否，不影響功能）。
-- 整份在同一個交易裡，任何一步失敗就整個不生效。可以重複執行（已改名的會略過）。
-- 還原：rollback_drop_2026_suffix.sql。改名前的資料與定義備份：C:\Users\laiyu\cpbl_fantasy_notes\backups\drop-2026-suffix\

begin;

do $$
declare
  m text[];
  pair text[];
  pairs text[][] := array[
    ['batting_stats_2026', 'batting_stats'],
    ['pitching_stats_2026', 'pitching_stats'],
    ['stats_entry_log_2026', 'stats_entry_log'],
    ['transactions_2026', 'transactions']
  ];
begin
  foreach m slice 1 in array pairs loop
    if to_regclass('public.' || m[1]) is not null and to_regclass('public.' || m[2]) is null then
      execute format('alter table public.%I rename to %I', m[1], m[2]);
    elsif to_regclass('public.' || m[2]) is not null and (select relkind from pg_class where oid = to_regclass('public.' || m[2])) = 'r' then
      raise notice '% 已經是新名稱，略過', m[2];
    else
      raise exception '無法改名 %：新名稱 % 已被其他物件占用', m[1], m[2];
    end if;
  end loop;
end $$;

-- 序列
do $$
begin
  if to_regclass('public.stats_entry_log_2026_id_seq') is not null and to_regclass('public.stats_entry_log_id_seq') is null then
    alter sequence public.stats_entry_log_2026_id_seq rename to stats_entry_log_id_seq;
  end if;
end $$;

-- 索引（名稱沒被占用才改）
do $$
declare
  r record;
begin
  for r in select * from (values
      ('idx_batting_2026_active_players',        'idx_batting_active_players'),
      ('idx_batting_2026_date_player',           'idx_batting_date_player'),
      ('idx_pitching_2026_active_pitchers',      'idx_pitching_active_pitchers'),
      ('idx_pitching_2026_date_player',          'idx_pitching_date_player'),
      ('idx_stats_entry_log_2026_game_uuid',     'idx_stats_entry_log_game_uuid'),
      ('stats_entry_log_2026_game_uuid_team_key','stats_entry_log_game_uuid_team_key'),
      ('stats_entry_log_2026_pkey',              'stats_entry_log_pkey'),
      ('transactions_2025_pkey',                'transactions_pkey'),
      ('idx_transactions_2026_league_manager',   'idx_transactions_league_manager'),
      ('idx_txn2026_league_manager_addtype_time','idx_txn_league_manager_addtype_time'),
      ('idx_txn2026_league_time',                'idx_txn_league_time'),
      ('idx_txn2026_trade_group',                'idx_txn_trade_group'),
      ('idx_txn2026_weekly_adds_partial',        'idx_txn_weekly_adds_partial')
    ) as t(old_name, new_name)
  loop
    if to_regclass('public.' || r.old_name) is not null and to_regclass('public.' || r.new_name) is null then
      execute format('alter index public.%I rename to %I', r.old_name, r.new_name);
    end if;
  end loop;
end $$;

-- 外鍵（名稱在各表內唯一，不會跟別人衝突）
do $$
begin
  if exists (select 1 from pg_constraint where conname = 'batting_stats_2026_player_id_fkey') then
    alter table public.batting_stats rename constraint batting_stats_2026_player_id_fkey to batting_stats_player_id_fkey;
  end if;
  if exists (select 1 from pg_constraint where conname = 'pitching_stats_2026_player_id_fkey') then
    alter table public.pitching_stats rename constraint pitching_stats_2026_player_id_fkey to pitching_stats_player_id_fkey;
  end if;
  if exists (select 1 from pg_constraint where conname = 'stats_entry_log_2026_game_uuid_fkey') then
    alter table public.stats_entry_log rename constraint stats_entry_log_2026_game_uuid_fkey to stats_entry_log_game_uuid_fkey;
  end if;
end $$;

-- 函式裡寫死的舊表名（只換這 4 個；cpbl_schedule_2026 等其他名稱不動）
do $$
declare
  f text;
  d text;
  nd text;
begin
  foreach f in array array['process_accepted_trades', 'process_daily_waivers', 'sim_season_advance', 'cpbl_backfill_tick'] loop
    select pg_get_functiondef(p.oid) into d
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = f;
    if d is null then
      raise notice '找不到函式 %，略過', f;
      continue;
    end if;
    nd := regexp_replace(d, '\m(batting_stats|pitching_stats|stats_entry_log|transactions)_2026\M', '\1', 'g');
    if nd <> d then
      execute nd;
      raise notice '已更新函式 %', f;
    end if;
  end loop;
end $$;

-- 舊名稱的相容視圖（部署空窗期用，之後由 20261208_drop_2026_compat_views.sql 刪除）
create or replace view public.batting_stats_2026 with (security_invoker = true) as select * from public.batting_stats;
create or replace view public.pitching_stats_2026 with (security_invoker = true) as select * from public.pitching_stats;
create or replace view public.stats_entry_log_2026 with (security_invoker = true) as select * from public.stats_entry_log;
create or replace view public.transactions_2026 with (security_invoker = true) as select * from public.transactions;

revoke all on public.batting_stats_2026, public.pitching_stats_2026, public.stats_entry_log_2026, public.transactions_2026 from anon, authenticated;
grant all on public.batting_stats_2026, public.pitching_stats_2026, public.stats_entry_log_2026, public.transactions_2026 to service_role;

commit;
