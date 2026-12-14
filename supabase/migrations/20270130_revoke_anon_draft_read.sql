-- #142（第 2 步）：收回 anon 對 draft_picks、league_statuses 的 SELECT。
--
-- ⚠️ 不要提前套用：套用後，舊版選秀室（用 postgres_changes 訂閱）會收不到即時推送，只剩 5 秒輪詢。
-- 前置條件：已套用 20270129_draft_broadcast.sql，並且部署了「監聽 broadcast」的網站版本、確認選秀室即時更新正常。
--
-- 之後選秀資料只能由伺服器（service_role）讀取，網站 API 都有權限檢查；公開的 anon key 讀不到任何聯盟的選秀結果。
-- 可重複執行。還原請用 supabase/rollbacks/rollback_revoke_anon_draft_read.sql。

drop policy if exists "draft_picks_realtime_read" on public.draft_picks;
drop policy if exists "league_statuses_realtime_read" on public.league_statuses;
revoke select on public.draft_picks, public.league_statuses from anon;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270130_revoke_anon_draft_read') on conflict do nothing;
