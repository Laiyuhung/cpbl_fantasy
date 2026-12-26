-- 還原 20270162：移除新增的主鍵與索引，把 player_list 的重複唯一索引建回來
begin;

alter table if exists public.real_life_player_status_2026   drop constraint if exists real_life_player_status_2026_pkey;
alter table if exists public.real_life_transactions_2026    drop constraint if exists real_life_transactions_2026_pkey;
alter table if exists public.season_start_major_2026        drop constraint if exists season_start_major_2026_pkey;
alter table if exists public.season_start_registration_2026 drop constraint if exists season_start_registration_2026_pkey;
-- 補主鍵時欄位被設成 NOT NULL；移除主鍵不會自動放回 NULL，還原到原本的可為 NULL：
alter table if exists public.real_life_player_status_2026   alter column player_id drop not null;
alter table if exists public.real_life_transactions_2026    alter column id drop not null;
alter table if exists public.season_start_major_2026        alter column id drop not null;
alter table if exists public.season_start_registration_2026 alter column id drop not null;

drop index if exists public.idx_batting_stats_player;
drop index if exists public.idx_batting_stats_2025_player;
drop index if exists public.idx_pitching_stats_player;
drop index if exists public.idx_pitching_stats_2025_player;
drop index if exists public.idx_matchups_manager_b;
drop index if exists public.idx_matchups_winner_manager;
drop index if exists public.idx_matchups_tiebreak_winner;
drop index if exists public.idx_roster_positions_manager;
drop index if exists public.idx_draft_roster_assign_manager;
drop index if exists public.idx_draft_roster_assign_player;
drop index if exists public.idx_draft_picks_manager;
drop index if exists public.idx_draft_picks_player;
drop index if exists public.idx_starting_lineup_player;

create unique index if not exists idx_player_list_id_unique on public.player_list using btree (player_id);

commit;

delete from public.schema_migrations where version = '20270162_db_keys_indexes';
