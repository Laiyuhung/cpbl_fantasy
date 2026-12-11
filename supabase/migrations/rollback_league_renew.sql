-- 還原 20270107_league_renew.sql（會刪掉所有邀請紀錄與續開來源欄位）
drop trigger if exists notify_invite on public.league_invites;
drop function if exists public.trg_notify_invite();
drop table if exists public.league_invites;
drop index if exists public.league_settings_renewed_from_uniq;
alter table public.league_settings drop constraint if exists league_settings_renewed_from_fkey;
alter table public.league_settings drop column if exists renewed_from;
create or replace function public.trg_archived_leagues_series()
returns trigger
language plpgsql
as $$
begin
  new.series_id := coalesce(new.series_id, new.league_id);  -- 沒指定就自己一個系列（archive_season() 也走這裡）
  return new;
end;
$$;
