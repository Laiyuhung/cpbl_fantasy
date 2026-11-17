-- 步驟 2：回收空間。必須「單獨」執行（VACUUM 不能和其他語句放在同一個交易裡）。
-- 會暫時鎖住表，約需一到兩分鐘；目前只有 1 個選秀前的聯盟，其餘 62 個都已結束，影響很小。
VACUUM (FULL, ANALYZE) public.league_roster_positions;
VACUUM (FULL) cron.job_run_details;
