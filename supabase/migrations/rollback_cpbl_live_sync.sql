-- 還原 20261231_cpbl_live_sync.sql
select cron.unschedule('cpbl-live-tick') where exists (select 1 from cron.job where jobname = 'cpbl-live-tick');
select cron.unschedule('cpbl-live-runs-purge') where exists (select 1 from cron.job where jobname = 'cpbl-live-runs-purge');
drop function if exists public.cpbl_live_tick();
drop table if exists public.cpbl_live_runs;
drop table if exists public.cpbl_live_config;
notify pgrst, 'reload schema';
