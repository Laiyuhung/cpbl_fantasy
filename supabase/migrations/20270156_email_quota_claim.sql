-- #178：每個帳號每天（台灣時間）最多寄 5 封系統信（驗證信、重設信、帳號已存在通知合併計算）。
-- 原本程式先讀次數、寄信後再寫回；同時送來好幾個請求時大家讀到同一個次數，全部都會寄（本機實測 10 個同時請求寄出 10 封）。
-- 這個函式在一條 UPDATE 裡判斷並加一：同一時間只有額度內的請求會扣到。
-- 回傳扣完後的次數；回傳 null 表示今天額度已用完（或找不到這個帳號），不該寄信。

create or replace function public.claim_daily_email_quota(p_manager_id uuid, p_max int)
returns int
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_count int;
begin
  update public.managers m
  set verification_email_sent_count = case
        when m.last_verification_email_sent_at is not null
         and (m.last_verification_email_sent_at at time zone 'Asia/Taipei')::date = v_today
        then coalesce(m.verification_email_sent_count, 0) + 1
        else 1
      end,
      last_verification_email_sent_at = now()
  where m.manager_id = p_manager_id
    and (
      m.last_verification_email_sent_at is null
      or (m.last_verification_email_sent_at at time zone 'Asia/Taipei')::date <> v_today
      or coalesce(m.verification_email_sent_count, 0) < p_max
    )
  returning m.verification_email_sent_count into v_count;

  return v_count;  -- 沒有更新到任何一列時是 null
end;
$$;

revoke all on function public.claim_daily_email_quota(uuid, int) from public, anon, authenticated;
grant execute on function public.claim_daily_email_quota(uuid, int) to service_role;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270156_email_quota_claim') on conflict do nothing;
