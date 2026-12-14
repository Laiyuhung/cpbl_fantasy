-- 還原 20270135_league_roster_lock.sql（route 改回原本的寫法之後才能還原；否則 finalized／member 會呼叫不存在的函式）
drop function if exists public.finalize_league_teams(uuid, uuid);
drop function if exists public.remove_league_member(uuid, uuid);
delete from public.schema_migrations where version = '20270135_league_roster_lock';
