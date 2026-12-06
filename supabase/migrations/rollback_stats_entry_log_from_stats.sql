-- 還原 20261217_stats_entry_log_from_stats.sql：把登錄紀錄表換回來（並把目前視圖算出的登錄狀態補進去），拿掉新增的索引、外鍵與欄位。
-- 注意：拿掉欄位後，數據屬於哪一場比賽的資訊會消失（數據本身不變）。還原後後台頁面也要退回舊版（會自己另外寫登錄紀錄）。
begin;

create temp table _stats_entry_log_now on commit drop as select game_uuid, team from public.stats_entry_log;

drop view if exists public.stats_entry_log;
do $$
begin
  if to_regclass('public.stats_entry_log_archive') is not null then
    alter table public.stats_entry_log_archive rename to stats_entry_log;
  end if;
end $$;

insert into public.stats_entry_log (game_uuid, team)
select game_uuid, team from _stats_entry_log_now
on conflict (game_uuid, team) do nothing;

drop index if exists public.batting_stats_game_player_uniq;
drop index if exists public.pitching_stats_game_player_uniq;
drop index if exists public.idx_batting_stats_game_uuid;
drop index if exists public.idx_pitching_stats_game_uuid;
alter table public.batting_stats  drop constraint if exists batting_stats_game_uuid_fkey;
alter table public.pitching_stats drop constraint if exists pitching_stats_game_uuid_fkey;
alter table public.batting_stats  drop column if exists game_uuid, drop column if exists team;
alter table public.pitching_stats drop column if exists game_uuid, drop column if exists team;

commit;
