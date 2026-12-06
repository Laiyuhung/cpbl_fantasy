-- 還原 20261207_drop_2026_suffix.sql：把 4 張表改回 2026 後綴、函式裡的表名改回去、刪掉相容視圖。資料不會動。
-- 還原後程式也要退回舊版（改用 *_2026 名稱）。
begin;

drop view if exists public.batting_stats_2026;
drop view if exists public.pitching_stats_2026;
drop view if exists public.stats_entry_log_2026;
drop view if exists public.transactions_2026;

alter table public.batting_stats rename to batting_stats_2026;
alter table public.pitching_stats rename to pitching_stats_2026;
alter table public.stats_entry_log rename to stats_entry_log_2026;
alter table public.transactions rename to transactions_2026;
alter sequence public.stats_entry_log_id_seq rename to stats_entry_log_2026_id_seq;

alter index if exists public.idx_batting_active_players rename to idx_batting_2026_active_players;
alter index if exists public.idx_batting_date_player rename to idx_batting_2026_date_player;
alter index if exists public.idx_pitching_active_pitchers rename to idx_pitching_2026_active_pitchers;
alter index if exists public.idx_pitching_date_player rename to idx_pitching_2026_date_player;
alter index if exists public.idx_stats_entry_log_game_uuid rename to idx_stats_entry_log_2026_game_uuid;
alter index if exists public.stats_entry_log_game_uuid_team_key rename to stats_entry_log_2026_game_uuid_team_key;
alter index if exists public.stats_entry_log_pkey rename to stats_entry_log_2026_pkey;
alter index if exists public.transactions_pkey rename to transactions_2025_pkey;
alter index if exists public.idx_transactions_league_manager rename to idx_transactions_2026_league_manager;
alter index if exists public.idx_txn_league_manager_addtype_time rename to idx_txn2026_league_manager_addtype_time;
alter index if exists public.idx_txn_league_time rename to idx_txn2026_league_time;
alter index if exists public.idx_txn_trade_group rename to idx_txn2026_trade_group;
alter index if exists public.idx_txn_weekly_adds_partial rename to idx_txn2026_weekly_adds_partial;

alter table public.batting_stats_2026 rename constraint batting_stats_player_id_fkey to batting_stats_2026_player_id_fkey;
alter table public.pitching_stats_2026 rename constraint pitching_stats_player_id_fkey to pitching_stats_2026_player_id_fkey;
alter table public.stats_entry_log_2026 rename constraint stats_entry_log_game_uuid_fkey to stats_entry_log_2026_game_uuid_fkey;

-- 函式：把表名改回去（完整原始定義也備份在 C:\Users\laiyu\cpbl_fantasy_notes\backups\drop-2026-suffix\functions\）
do $$
declare
  f text; d text; nd text;
begin
  foreach f in array array['process_accepted_trades', 'process_daily_waivers', 'sim_season_advance'] loop
    select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = f;
    nd := regexp_replace(d, '\m(batting_stats|pitching_stats|stats_entry_log)\M(?!_)', '\1_2026', 'g');
    nd := regexp_replace(nd, '(public\.|\s)transactions(\s|\()', '\1transactions_2026\2', 'g');
    if nd <> d then execute nd; end if;
  end loop;
end $$;

commit;
