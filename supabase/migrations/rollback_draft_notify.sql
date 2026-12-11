-- 還原 20270112_draft_notify.sql（已存在的 draft 通知會一併刪除）
drop trigger if exists notify_draft_pick on public.draft_picks;
drop trigger if exists notify_draft_start on public.league_statuses;
drop function if exists public.trg_draft_notify_pick();
drop function if exists public.trg_draft_notify_start();
drop function if exists public.draft_notify_progress(uuid);
delete from public.notifications where kind = 'draft';
alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('trade', 'waiver', 'move', 'league', 'system'));
create or replace function public.notify_pref_allows(p_manager uuid, p_league uuid, p_kind text)
returns boolean language sql stable set search_path = public, pg_temp as $$
  select coalesce((
    select case p_kind when 'trade' then p.trade when 'waiver' then p.waiver when 'move' then p.move when 'league' then p.league else true end
           and not (p_league is not null and p_league = any(p.muted_league_ids))
    from public.notification_prefs p where p.manager_id = p_manager
  ), true);
$$;
alter table public.notification_prefs drop column if exists draft;
