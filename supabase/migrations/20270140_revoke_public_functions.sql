-- 收回 PUBLIC／anon／authenticated 對 public schema 所有函式的執行權（#204）
-- 背景：20261119 用「alter default privileges ... in schema public revoke ... from public」想讓新函式預設不開放，
--       但 schema 範圍的 default privileges 無法收回全域預設（函式預設 EXECUTE 給 PUBLIC），所以之後新建又沒逐一 revoke 的函式，
--       anon（前端公開金鑰）都能經 /rest/v1/rpc/<函式> 直接呼叫。正式庫實測有 38 個，其中 SECURITY DEFINER 的 notify_one、
--       notify_league_members（可對任何人寫入通知並推播）、run_draft_maintenance（可隨時觸發選秀重置）最嚴重。
-- 做法：1) 現有函式全部收回；只留 service_role（本站 API 唯一入口）與擁有者 postgres（pg_cron、觸發器）。
--       2) 用「不帶 in schema」的 alter default privileges 關掉全域預設，之後新增的函式預設就不開放。
-- 不受影響：觸發器（觸發時不檢查 EXECUTE）、pg_cron（以 postgres 執行）、SECURITY DEFINER 函式內部互相呼叫（以擁有者身分）、service_role。
-- 可重複執行。還原：supabase/rollbacks/rollback_revoke_public_functions.sql（不建議）。
-- 執行後驗證：node supabase/scripts/check-anon-functions.mjs（應該印出 0 個）。

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on all functions in schema public to service_role;

alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;

insert into public.schema_migrations (version) values ('20270140_revoke_public_functions') on conflict do nothing;
