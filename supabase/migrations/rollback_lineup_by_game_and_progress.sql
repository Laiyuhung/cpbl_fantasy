-- 還原 20270101_lineup_by_game_and_progress.sql（自動登錄的打序列會一併刪除；手動登錄的保留）
do $$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'starting_lineup' and column_name = 'source') then
    delete from public.starting_lineup where source = 'auto';
  end if;
end $$;
alter table public.starting_lineup drop constraint if exists starting_lineup_source_check;
drop index if exists public.starting_lineup_date_team_idx;
alter table public.starting_lineup drop column if exists game_no;
alter table public.starting_lineup drop column if exists source;
drop table if exists public.starting_lineup_official;
alter table public.cpbl_game_boxscores drop column if exists progress_sig;
alter table public.cpbl_game_boxscores drop column if exists progress_at;
do $$ begin
  if to_regclass('public.cpbl_live_config') is not null then
    alter table public.cpbl_live_config drop column if exists sync_lineup;
    alter table public.cpbl_live_config drop column if exists stall_minutes;
    alter table public.cpbl_live_config drop column if exists stalled_interval_min;
  end if;
end $$;
notify pgrst, 'reload schema';
