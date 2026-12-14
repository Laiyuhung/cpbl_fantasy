-- 還原 20270141：把被移除的索引建回來，並移除新增的兩個
create index if not exists idx_roster_player_lookup on public.league_roster_positions (player_id);
drop index if exists public.idx_roster_league_date;
drop index if exists public.idx_roster_player_date;
create index if not exists idx_draft_roster_assignments_league_manager on public.draft_roster_assignments (league_id, manager_id);
create index if not exists idx_league_members_league_manager on public.league_members (league_id, manager_id);
create index if not exists idx_ownership_lookup on public.league_player_ownership (league_id, player_id);
create index if not exists idx_ownership_league_player on public.league_player_ownership (league_id, player_id);
create index if not exists idx_ownership_league_manager on public.league_player_ownership (league_id, manager_id) where manager_id is not null;
create index if not exists idx_transactions_league_time on public.transactions (league_id, transaction_time desc);
create index if not exists idx_waiver_priority_league_manager on public.waiver_priority (league_id, manager_id);
create index if not exists idx_waiver_priority_lookup on public.waiver_priority (league_id, rank);
create index if not exists idx_draft_picks_league_round on public.draft_picks (league_id, pick_number);
create index if not exists idx_league_finalized_status_league_id on public.league_finalized_status (league_id);
delete from public.schema_migrations where version = '20270141_index_cleanup';
