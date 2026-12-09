-- 登入鎖定的「信箱解鎖」：同一個信箱輸錯 5 次被鎖時，寄一封解鎖信給「這個帳號的信箱」，本人點連結（再按一次按鈕）就立刻解除鎖定。
--   · 在 20261226_login_rate_limit.sql 的 login_attempts 上加兩欄：解鎖 token 的雜湊（只存雜湊）與到期時間。
--   · login_rate_fail 改成回傳 boolean：這次呼叫「剛好把信箱鎖住」才回 true（API 只在這個時候寄信，不會每次失敗都寄）。
--   · login_unlock_set：每個信箱同一時間最多一個有效的解鎖 token（1 小時）；已經有未過期的，就不再寄（所以每個帳號每小時最多一封，被惡意連續鎖也不會狂寄信）。
--   · login_unlock_use：用 token 雜湊解鎖，成功就刪掉整列（失敗次數、鎖、token 一起清）；一個 token 只能用一次。
-- 可重複執行。還原：rollback_login_unlock.sql（會把 login_rate_fail 改回 20261226 的版本）

alter table public.login_attempts add column if not exists unlock_token_hash text;
alter table public.login_attempts add column if not exists unlock_expires timestamptz;
create index if not exists login_attempts_unlock_hash_idx on public.login_attempts (unlock_token_hash) where unlock_token_hash is not null;

drop function if exists public.login_rate_fail(text, int, int, int);
create or replace function public.login_rate_fail(p_key text, p_max int, p_window_min int, p_lock_min int)
 returns boolean
 language plpgsql
as $function$
declare
  was_locked boolean; now_locked boolean;
begin
  select coalesce(locked_until > now(), false) into was_locked from public.login_attempts where key = left(p_key, 320);
  was_locked := coalesce(was_locked, false);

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

  select coalesce(locked_until > now(), false) into now_locked from public.login_attempts where key = left(p_key, 320);

  if random() < 0.01 then
    delete from public.login_attempts
     where window_start < now() - interval '1 day' and (locked_until is null or locked_until < now())
       and (unlock_expires is null or unlock_expires < now());
  end if;
  return now_locked and not was_locked;
end;
$function$;

-- 登記解鎖 token（只存雜湊）。這個信箱已經有未過期的 token → 回 false（呼叫端就不再寄信）
create or replace function public.login_unlock_set(p_key text, p_hash text, p_minutes int)
 returns boolean
 language plpgsql
as $function$
declare n int;
begin
  update public.login_attempts
     set unlock_token_hash = p_hash, unlock_expires = now() + make_interval(mins => p_minutes)
   where key = left(p_key, 320) and (unlock_token_hash is null or unlock_expires is null or unlock_expires < now());
  get diagnostics n = row_count;
  return n > 0;
end;
$function$;

-- 用 token 解鎖：成功回 true 並清掉這個信箱的失敗紀錄；token 錯誤、過期、用過了都回 false
create or replace function public.login_unlock_use(p_hash text)
 returns boolean
 language plpgsql
as $function$
declare n int;
begin
  delete from public.login_attempts where unlock_token_hash = p_hash and unlock_expires > now();
  get diagnostics n = row_count;
  return n > 0;
end;
$function$;

revoke all on function public.login_rate_fail(text, int, int, int) from public, anon, authenticated;
revoke all on function public.login_unlock_set(text, text, int) from public, anon, authenticated;
revoke all on function public.login_unlock_use(text) from public, anon, authenticated;
grant execute on function public.login_rate_fail(text, int, int, int) to service_role;
grant execute on function public.login_unlock_set(text, text, int) to service_role;
grant execute on function public.login_unlock_use(text) to service_role;
