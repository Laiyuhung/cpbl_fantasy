-- 還原 20270133_session_epoch.sql
-- 還原後，世代大於 0 的 session 會因簽章不符而失效（那些人要重新登入一次）；世代為 0 的不受影響。
drop function if exists public.bump_session_epoch(uuid);
alter table public.managers drop column if exists session_epoch;
delete from public.schema_migrations where version = '20270133_session_epoch';
