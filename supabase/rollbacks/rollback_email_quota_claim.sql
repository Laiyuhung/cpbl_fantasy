-- 還原 20270156：移除原子扣額度函式。程式找不到這個函式時會自動退回舊做法（先讀再寫），寄信不會中斷。
drop function if exists public.claim_daily_email_quota(uuid, int);
delete from public.schema_migrations where version = '20270156_email_quota_claim';
