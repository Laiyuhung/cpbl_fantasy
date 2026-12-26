-- #418 第 3 期：第一次登入的新手引導（首頁）要記錄「這個帳號看過了沒」，跨裝置共用。
--
-- managers.onboarding_seen_at（可為 NULL）：
--   · NULL        → 還沒看過引導（新註冊的帳號預設就是 NULL，首頁會顯示一次引導）
--   · 有時間      → 已經看過（按「開始使用」或點進教學時由 POST /api/user/onboarding 寫入）
-- 現有所有帳號回填成執行當下的時間：他們已經在用網站，不需要新手引導；之後只有新註冊的帳號會看到。
--   （要讓某個既有帳號也看到引導時：update public.managers set onboarding_seen_at = null where manager_id = '…';）
--
-- 可重複執行：只有「這次才建立欄位」時才回填。已經有欄位的話什麼都不動——
-- 否則第二次執行會把之後新註冊、還沒看過引導的帳號也回填掉。
-- 部署順序：欄位可以先建、再部署程式；反過來（程式先上、欄位還沒建）也不會壞，
-- 讀不到欄位時首頁當作「不顯示引導」。
-- 還原：rollbacks/rollback_onboarding_seen.sql。

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'managers' and column_name = 'onboarding_seen_at'
  ) then
    alter table public.managers add column onboarding_seen_at timestamptz;
    update public.managers set onboarding_seen_at = now();
  end if;
end $$;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270164_onboarding_seen') on conflict do nothing;
