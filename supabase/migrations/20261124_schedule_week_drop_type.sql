-- schedule_week 不需要「週類型」欄位：聯盟的補賽週／季後賽週是建立聯盟時依季後賽開始日期推算的，不看這張表；
-- 週的特別說明（補賽、明星賽…）寫在 label（名稱）就好。刪欄位時，它的 check 限制會一起消失。
-- 可重複執行。
alter table public.schedule_week drop column if exists week_type;
