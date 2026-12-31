-- 還原 20270181_offline_draft_reminders.sql：停掉排程 offline-draft-reminders、刪除 offline_draft_run_reminders()。可重複執行。
-- 已經發出的通知保留。

do $$
begin
  if exists (select 1 from cron.job where jobname = 'offline-draft-reminders') then
    perform cron.unschedule('offline-draft-reminders');
  end if;
end $$;

drop function if exists public.offline_draft_run_reminders();

delete from public.schema_migrations where version = '20270181_offline_draft_reminders';
