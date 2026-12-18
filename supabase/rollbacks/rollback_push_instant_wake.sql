-- 還原 20270160_push_instant_wake：移除即時喚起，回到只有每分鐘排程 notify_push_tick()。
-- （只想暫時停用：update／insert system_settings 的 push_instant_enabled = false 即可，不必還原。）
drop trigger if exists trg_notify_push_wake on public.notifications;
drop function if exists public.notify_push_wake();
delete from public.schema_migrations where version = '20270160_push_instant_wake';
notify pgrst, 'reload schema';
