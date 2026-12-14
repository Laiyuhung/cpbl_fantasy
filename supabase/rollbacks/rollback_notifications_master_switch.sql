-- 還原 20270106_notifications_master_switch.sql：把 notify_one() 與 notify_push_tick() 換回沒有總開關的版本
CREATE OR REPLACE FUNCTION public.notify_one(p_manager uuid, p_league uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if p_manager is null or not public.notify_pref_allows(p_manager, p_league, p_kind) then return; end if;
  insert into public.notifications (manager_id, league_id, kind, title, body, link, dedupe_key)
  values (p_manager, p_league, p_kind, p_title, p_body, p_link, p_dedupe)
  on conflict do nothing;
end $function$
;

CREATE OR REPLACE FUNCTION public.notify_push_tick()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_url text; v_secret text; v_req bigint;
begin
  if not exists (
    select 1 from public.notifications n
    where n.pushed_at is null and n.created_at > now() - interval '1 day'
      and exists (select 1 from public.push_subscriptions s where s.manager_id = n.manager_id)
  ) then return '沒有要推播的通知'; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'cpbl_app_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cpbl_cron_secret';
  if v_url is null or v_secret is null then raise exception '找不到 Vault 設定 cpbl_app_url／cpbl_cron_secret'; end if;
  select net.http_get(
    url := v_url || '/api/cron/notify-push',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 30000
  ) into v_req;
  return '已送出請求 #' || v_req;
end $function$
;

revoke all on function public.notify_push_tick() from public, anon, authenticated;
