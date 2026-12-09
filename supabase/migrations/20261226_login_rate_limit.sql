-- 登入次數限制：同一個信箱連續輸錯太多次、或同一個 IP 輸錯太多次，暫時鎖住（回 429），擋暴力猜密碼。
--   · login_attempts 只存「失敗」次數：key = 'email:<小寫信箱>' 或 'ip:<IP>'；信箱不存在也一樣計（不洩漏帳號是否存在）。
--   · 規則在 API 端（src/lib/loginRateLimit.js）：信箱 5 次／15 分鐘 → 鎖 15 分鐘；IP 30 次／15 分鐘 → 鎖 15 分鐘。登入成功會清掉該信箱的紀錄。
--   · 表開 RLS 且沒有任何政策（公開金鑰讀寫不到）；函式只授權給 service_role，匿名金鑰不能呼叫。
--   · 順手清舊資料：每次記錄失敗時，有 1% 機率刪掉 1 天前的紀錄，表不會一直長大。
-- 可重複執行。還原：rollback_login_rate_limit.sql

create table if not exists public.login_attempts (
  key          text primary key check (char_length(key) <= 320),
  fail_count   int not null default 0,
  window_start timestamptz not null default now(),
  locked_until timestamptz
);
alter table public.login_attempts enable row level security;

-- 傳入的 key 之中，最晚的「鎖到什麼時候」；沒有被鎖回 null
create or replace function public.login_rate_status(p_keys text[])
 returns timestamptz
 language sql
 stable
as $function$
  select max(locked_until) from public.login_attempts where key = any(p_keys) and locked_until > now();
$function$;

-- 記一次失敗；視窗過期就重算；達到上限就鎖住
create or replace function public.login_rate_fail(p_key text, p_max int, p_window_min int, p_lock_min int)
 returns void
 language plpgsql
as $function$
begin
  insert into public.login_attempts as t (key, fail_count, window_start, locked_until)
  values (left(p_key, 320), 1, now(), case when p_max <= 1 then now() + make_interval(mins => p_lock_min) end)
  on conflict (key) do update
    set fail_count   = case when t.window_start < now() - make_interval(mins => p_window_min) then 1 else t.fail_count + 1 end,
        window_start = case when t.window_start < now() - make_interval(mins => p_window_min) then now() else t.window_start end,
        locked_until = case
          when (case when t.window_start < now() - make_interval(mins => p_window_min) then 1 else t.fail_count + 1 end) >= p_max
            then now() + make_interval(mins => p_lock_min)
          when t.window_start < now() - make_interval(mins => p_window_min) then null
          else t.locked_until end;
  if random() < 0.01 then
    delete from public.login_attempts where window_start < now() - interval '1 day' and (locked_until is null or locked_until < now());
  end if;
end;
$function$;

create or replace function public.login_rate_clear(p_key text)
 returns void
 language sql
as $function$
  delete from public.login_attempts where key = left(p_key, 320);
$function$;

revoke all on function public.login_rate_status(text[]) from public, anon, authenticated;
revoke all on function public.login_rate_fail(text, int, int, int) from public, anon, authenticated;
revoke all on function public.login_rate_clear(text) from public, anon, authenticated;
grant execute on function public.login_rate_status(text[]) to service_role;
grant execute on function public.login_rate_fail(text, int, int, int) to service_role;
grant execute on function public.login_rate_clear(text) to service_role;
