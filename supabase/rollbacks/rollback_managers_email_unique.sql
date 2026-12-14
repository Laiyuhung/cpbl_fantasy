-- 還原 20270131_managers_email_unique.sql
drop index if exists public.managers_email_lower_uniq;
delete from public.schema_migrations where version = '20270131_managers_email_unique';
