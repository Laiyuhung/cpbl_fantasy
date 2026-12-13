-- 還原 20270116_roster_percentage_rpc.sql：移除函式（網站程式會自動退回舊的讀法）
drop function if exists public.get_roster_percentages();
