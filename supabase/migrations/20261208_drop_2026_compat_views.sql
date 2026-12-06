-- 程式（已改用 batting_stats / pitching_stats / stats_entry_log / transactions）部署到正式環境、確認沒問題之後再執行。
-- 刪掉 20261207_drop_2026_suffix.sql 為了部署空窗期留下的 4 個舊名稱相容視圖。只是視圖，不影響任何資料。
-- 執行前可以先確認沒有東西還在用舊名稱：Supabase 的 API 記錄裡搜尋 batting_stats_2026 等字樣應該已經沒有新請求。
drop view if exists public.batting_stats_2026;
drop view if exists public.pitching_stats_2026;
drop view if exists public.stats_entry_log_2026;
drop view if exists public.transactions_2026;
