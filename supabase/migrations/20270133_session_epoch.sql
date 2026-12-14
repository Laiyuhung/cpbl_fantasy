-- #132：「登出其他所有裝置」讓 session 真正失效。
--
-- managers.session_epoch（session 世代）放在 session 簽章裡（見 src/lib/shared/session.js）；
-- 呼叫 bump_session_epoch 把它加 1，所有已簽發的舊 session 立刻失效。改密碼本來就會讓舊 session 失效，維持不變。
-- 部署順序沒有限制：資料庫還沒有這個欄位時，網站把世代視為 0（不會把任何人登出）；套用之後才能使用「登出其他所有裝置」。
-- 可重複執行。還原請用 supabase/rollbacks/rollback_session_epoch.sql。

alter table public.managers add column if not exists session_epoch integer not null default 0;

create or replace function public.bump_session_epoch(p_manager_id uuid)
returns integer
language sql
security definer
set search_path = public
as $$
  update public.managers set session_epoch = session_epoch + 1
  where manager_id = p_manager_id
  returning session_epoch;
$$;

revoke all on function public.bump_session_epoch(uuid) from public, anon, authenticated;
grant execute on function public.bump_session_epoch(uuid) to service_role;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270133_session_epoch') on conflict do nothing;
