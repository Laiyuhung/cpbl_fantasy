-- 還原 20270162_purge_unverified_accounts.sql（已刪除的帳號不會復原，只是停止之後的清理）
do $$
begin
  if exists (select 1 from cron.job where jobname = 'purge-unverified-accounts') then
    perform cron.unschedule('purge-unverified-accounts');
  end if;
end $$;
drop function if exists public.purge_unverified_accounts(int, boolean, int);
alter table public.cron_business_runs drop column if exists detail;
delete from public.cron_business_runs where jobname = 'purge-unverified-accounts';
delete from public.schema_migrations where version = '20270162_purge_unverified_accounts';
