-- 還原 20270129_draft_broadcast.sql
drop trigger if exists league_statuses_broadcast on public.league_statuses;
drop trigger if exists draft_picks_broadcast_del on public.draft_picks;
drop trigger if exists draft_picks_broadcast_ins on public.draft_picks;
drop trigger if exists draft_picks_broadcast_row on public.draft_picks;
drop function if exists public.trg_league_statuses_broadcast();
drop function if exists public.trg_draft_picks_broadcast_del();
drop function if exists public.trg_draft_picks_broadcast_ins();
drop function if exists public.trg_draft_picks_broadcast_row();
drop function if exists public.draft_broadcast(uuid, text);
