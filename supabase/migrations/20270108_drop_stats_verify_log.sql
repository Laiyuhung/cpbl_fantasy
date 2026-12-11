-- 移除「2025 數據核對」功能：核對紀錄表不再使用。
-- 注意：batting_stats_2025／pitching_stats_2025 是 2025 賽季的數據本身（mv_*_2025 視圖與球員資格都依賴它），不在這裡刪。
-- 刪除前的 216 筆已備份在 cpbl_fantasy_notes/backups/stats_verify_log_backup.json。
drop table if exists public.stats_verify_log;
