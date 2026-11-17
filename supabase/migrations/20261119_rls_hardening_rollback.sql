-- 緊急還原：把 20261119_rls_hardening.sql 的權限收回動作全部復原成「修正前」的狀態。
-- 只有在新版程式碼來不及部署、網站因為 RLS 而壞掉時才用。還原後資料庫又會回到對公開金鑰完全開放，請盡快重新套用。

do $$
declare r record;
begin
  for r in
    select c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
      and c.relname not in ('league_quota_ledger', 'draft_room_state')  -- 這兩張是新表，本來就該鎖著
  loop
    execute format('alter table public.%I disable row level security', r.relname);
  end loop;
end $$;

grant all on all tables    in schema public to anon, authenticated;
grant all on all sequences in schema public to anon, authenticated;
-- 新表（額度帳本、選秀室記錄）本來就不該對外開放；表還沒建立就略過
do $$
declare t text;
begin
  foreach t in array array['league_quota_ledger', 'draft_room_state', 'league_quota_balance'] loop
    if to_regclass('public.' || t) is not null then
      execute format('revoke all on public.%I from anon, authenticated', t);
    end if;
  end loop;
end $$;
grant execute on all functions in schema public to public, anon, authenticated, service_role;

alter default privileges for role postgres in schema public grant all on tables    to anon, authenticated;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated;
alter default privileges for role postgres in schema public grant execute on functions to public;
