-- 還原 20261227：移除信箱解鎖，login_rate_fail 改回 20261226 的版本（回傳 void）。
drop function if exists public.login_unlock_use(text);
drop function if exists public.login_unlock_set(text, text, int);
drop function if exists public.login_rate_fail(text, int, int, int);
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
revoke all on function public.login_rate_fail(text, int, int, int) from public, anon, authenticated;
grant execute on function public.login_rate_fail(text, int, int, int) to service_role;
drop index if exists public.login_attempts_unlock_hash_idx;
alter table public.login_attempts drop column if exists unlock_token_hash;
alter table public.login_attempts drop column if exists unlock_expires;
