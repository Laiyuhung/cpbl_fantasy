-- 還原 20261228：移除公開加入審核（程式碼遇到欄位／資料表不存在會當成「不需要審核」）。
drop table if exists public.league_join_requests;
alter table public.league_settings drop constraint if exists league_settings_public_join_approval_check;
alter table public.league_settings drop column if exists public_join_requires_approval;
