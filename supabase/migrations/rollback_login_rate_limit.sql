-- 還原 20261226：移除登入次數限制（網站程式有退路：函式不存在時不限制、照常登入）。
drop function if exists public.login_rate_status(text[]);
drop function if exists public.login_rate_fail(text, int, int, int);
drop function if exists public.login_rate_clear(text);
drop table if exists public.login_attempts;
