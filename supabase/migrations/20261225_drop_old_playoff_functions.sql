-- 刪除舊版手動季後賽工具：引用已不存在的欄位（壞掉），已被 playoff_cycle_league / playoff_engine 取代。
-- 已確認：沒有其他函式、程式碼、排程引用它們。還原需從 supabase/dump/functions 的舊檔（git 歷史）重建。
drop function if exists public.setup_league_playoffs(uuid);
drop function if exists public.process_playoff_round_advancement(uuid);
