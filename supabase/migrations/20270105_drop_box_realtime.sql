-- 官網數據模式改成前端依爬取頻率主動重抓（/api/cpbl/box-cadence），不再用 Realtime：拿掉訊號表 cpbl_box_updates、觸發器與發布清單。
-- 可重複執行。要還原請執行 20261223_box_realtime.sql（並把前端換回舊版）。
drop trigger if exists trg_cpbl_box_touch on public.cpbl_game_boxscores;
drop function if exists public.cpbl_box_touch();
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'cpbl_box_updates') then
    alter publication supabase_realtime drop table public.cpbl_box_updates;
  end if;
end $$;
drop table if exists public.cpbl_box_updates;
