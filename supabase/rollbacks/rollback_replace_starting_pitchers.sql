-- 還原 20270149_replace_starting_pitchers.sql（還原後要把網站退回 delete + insert 的版本）
drop function if exists public.replace_starting_pitchers(date, jsonb);
delete from public.schema_migrations where version = '20270149_replace_starting_pitchers';
notify pgrst, 'reload schema';
