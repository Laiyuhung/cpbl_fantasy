-- 還原 20270130_revoke_anon_draft_read.sql（恢復 20261119_rls_hardening.sql 第 6 節的設定）
grant select on public.draft_picks, public.league_statuses to anon;
drop policy if exists "draft_picks_realtime_read" on public.draft_picks;
create policy "draft_picks_realtime_read" on public.draft_picks for select to anon using (true);
drop policy if exists "league_statuses_realtime_read" on public.league_statuses;
create policy "league_statuses_realtime_read" on public.league_statuses for select to anon using (true);
