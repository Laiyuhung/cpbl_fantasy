-- 還原 20270123_waiver_claim_functions.sql
drop function if exists public.add_waiver_claim(uuid, uuid, uuid, uuid, date);
drop function if exists public.reorder_waiver_claims(uuid, uuid[]);
drop function if exists public.remove_waiver_claim(uuid, uuid);
