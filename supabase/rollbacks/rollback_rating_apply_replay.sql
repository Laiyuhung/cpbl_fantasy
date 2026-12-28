-- 還原 20270169_rating_apply_replay.sql：刪掉整批重寫函式，並把兩個函式的 service_role 執行權限還原成套用前的狀態。
-- 還原後網站端若仍是 #491 的程式，結算會因找不到 rating_apply_replay 而失敗；請一併把網站程式還原到 #489 的版本。
drop function if exists public.rating_apply_replay(bigint, bigint, date, jsonb, jsonb, jsonb);
grant execute on function public.rating_settle_tick() to service_role;
grant execute on function public.trg_test_league_inherit_renewal() to service_role;
delete from public.schema_migrations where version = '20270169_rating_apply_replay';

notify pgrst, 'reload schema';
