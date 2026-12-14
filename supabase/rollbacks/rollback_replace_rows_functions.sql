-- 還原 20270137：刪除兩個函式與兩個唯一索引（程式碼要先回到舊版再執行，否則寫入會失敗）
drop function if exists public.replace_starting_lineup(date, text, int, boolean, jsonb, text);
drop function if exists public.replace_real_life_transactions(date[], jsonb, boolean);
drop index if exists public.starting_lineup_natural_uniq;
drop index if exists public.real_life_transactions_natural_uniq;
delete from public.schema_migrations where version = '20270137_replace_rows_functions';
