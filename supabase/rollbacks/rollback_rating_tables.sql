-- 還原 20270166_rating_tables.sql：刪掉戰績分的兩張表（衍生資料，之後可由對戰重放重建）。
-- 先停掉每日結算（rollback_rating_settle_schedule.sql）再執行，否則排程下一次呼叫會因為找不到資料表而記為失敗。
drop table if exists public.manager_rating_history;
drop table if exists public.manager_ratings;
notify pgrst, 'reload schema';
delete from public.schema_migrations where version = '20270166_rating_tables';
