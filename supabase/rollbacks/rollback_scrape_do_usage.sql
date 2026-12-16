-- 還原 20270153_scrape_do_usage.sql（程式會自動退回舊算法：本月用量只加總 cpbl_live_runs）
select cron.unschedule('scrape-do-usage-purge') where exists (select 1 from cron.job where jobname = 'scrape-do-usage-purge');
drop function if exists public.scrape_do_usage_summary(timestamptz, timestamptz);
drop table if exists public.scrape_do_usage;
delete from public.schema_migrations where version = '20270153_scrape_do_usage';
notify pgrst, 'reload schema';
