-- 還原 20270138（程式碼要先回到舊版再執行）
drop function if exists public.replace_league_schedule(uuid, jsonb);
drop function if exists public.replace_league_weights(uuid, jsonb);
delete from public.schema_migrations where version = '20270138_replace_league_schedule';
