-- 還原 20270125_roster_functions.sql
drop function if exists public.add_drop_player(uuid, uuid, uuid, uuid, text, date, date, text, date, date, uuid);
drop function if exists public.roster_move(uuid, uuid, date, jsonb);
drop function if exists public.sync_roster_forward(uuid, uuid, date);
