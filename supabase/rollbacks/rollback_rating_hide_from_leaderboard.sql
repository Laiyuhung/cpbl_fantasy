-- 還原 20270175_rating_hide_from_leaderboard.sql：拿掉 managers.hide_from_leaderboard。
-- 玩家之前選的「不在排行榜顯示」會消失（欄位刪除），所有人回到照常顯示；程式讀不到欄位時視為沒有人隱藏，隱藏開關顯示「功能尚未啟用」。
-- 可重複執行。
alter table public.managers drop column if exists hide_from_leaderboard;

notify pgrst, 'reload schema';

delete from public.schema_migrations where version = '20270175_rating_hide_from_leaderboard';
