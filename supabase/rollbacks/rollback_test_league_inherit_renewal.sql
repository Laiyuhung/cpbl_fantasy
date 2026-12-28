-- 還原 20270167_test_league_inherit_renewal.sql：拿掉觸發器與函式（已經被繼承標記的聯盟不會被取消標記）。
drop trigger if exists test_league_inherit_renewal on public.league_settings;
drop function if exists public.trg_test_league_inherit_renewal();
delete from public.schema_migrations where version = '20270167_test_league_inherit_renewal';
