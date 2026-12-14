-- 還原 20270113_invite_force_notify.sql（回到所有通知都看個別開關與靜音）
create or replace function public.notify_one(p_manager uuid, p_league uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not coalesce((select value_bool from public.system_settings where key = 'notifications_enabled'), true) then return; end if;
  if p_manager is null or not public.notify_pref_allows(p_manager, p_league, p_kind) then return; end if;
  insert into public.notifications (manager_id, league_id, kind, title, body, link, dedupe_key)
  values (p_manager, p_league, p_kind, p_title, p_body, p_link, p_dedupe)
  on conflict do nothing;
end $$;
