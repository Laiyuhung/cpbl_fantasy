-- 還原 20270168_rating_settle_schedule.sql：取消排程、刪掉呼叫函式（已結算的戰績分保留）。
do $$
begin
  if exists (select 1 from cron.job where jobname = 'rating-settle') then
    perform cron.unschedule('rating-settle');
  end if;
end $$;
drop function if exists public.rating_settle_tick();
delete from public.cron_business_runs where jobname = 'rating-settle';
delete from public.schema_migrations where version = '20270168_rating_settle_schedule';
