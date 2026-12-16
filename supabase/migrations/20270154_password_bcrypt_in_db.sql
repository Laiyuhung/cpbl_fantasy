-- #353：密碼雜湊改由資料庫（pgcrypto）計算，Worker 不再跑很耗 CPU 的 bcryptjs。
-- 背景：bcryptjs（純 JavaScript）cost 10 一次約 70～85ms CPU，Workers 免費方案每個請求只有 10ms CPU，
--       /api/login 常被 Cloudflare 以 1102 擋下。pgcrypto 的 bcrypt 是 C 實作，在資料庫算，不吃 Worker 的 CPU。
-- 強度不變：一樣是 bcrypt cost 10，資料表裡的雜湊格式不變，不需要搬資料，也不會讓任何人登出。
--
-- 相容性（PostgreSQL 16 實測）：pgcrypto 的 crypt() 不認得 bcryptjs 產生的 `$2b$` 前綴（會默默算成別的演算法、永遠比對失敗），
-- 但 `$2b$`／`$2y$` 與 `$2a$` 是同一個演算法（差別只在舊版實作的長密碼錯誤，bcrypt 本來就只看前 72 bytes），
-- 所以比對前把前綴換成 `$2a$` 再算。已用 bcryptjs 產生的雜湊（含中文、emoji、單引號、超過 72 字元）驗證：
-- 換前綴後正確密碼比對成功、錯誤密碼失敗；pgcrypto 產生的 `$2a$` 雜湊 bcryptjs 也驗得過。
--
-- 只開放給 service_role（伺服器端）；anon／authenticated 不能呼叫，免得被拿來當離線猜密碼的工具。

-- 新密碼 → bcrypt 雜湊（cost 10，`$2a$` 前綴）
create or replace function public.password_hash(p_password text)
 returns text
 language sql
 volatile
 security definer
 set search_path = public, extensions, pg_temp
as $function$
  select crypt(coalesce(p_password, ''), gen_salt('bf', 10));
$function$;

-- 密碼是否與雜湊相符。雜湊是空的或不是 bcrypt（例如帳號不存在）時，照樣對固定的假雜湊算一次再回 false，
-- 讓「帳號不存在」與「密碼錯誤」花的時間差不多，無法從回應時間判斷信箱有沒有註冊。
create or replace function public.password_verify(p_password text, p_hash text)
 returns boolean
 language plpgsql
 volatile
 security definer
 set search_path = public, extensions, pg_temp
as $function$
declare
  dummy constant text := '$2a$10$KIRy5qf5CHz9Ilonl0wS0uaTMcoews5e28K4z4dA5YmgKG/b4nZaC';
  h text := p_hash;
begin
  if h is null or h !~ '^\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}$' then
    perform crypt(coalesce(p_password, ''), dummy);
    return false;
  end if;
  h := '$2a$' || substr(h, 5);
  return crypt(coalesce(p_password, ''), h) = h;
end;
$function$;

revoke all on function public.password_hash(text) from public, anon, authenticated;
revoke all on function public.password_verify(text, text) from public, anon, authenticated;
grant execute on function public.password_hash(text) to service_role;
grant execute on function public.password_verify(text, text) to service_role;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270154_password_bcrypt_in_db') on conflict do nothing;
