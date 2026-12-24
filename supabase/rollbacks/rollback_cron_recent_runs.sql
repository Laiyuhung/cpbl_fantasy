-- 還原 20270161_cron_recent_runs.sql
drop function if exists public.cron_recent_runs(text, int);
delete from public.schema_migrations where version = '20270161_cron_recent_runs';
