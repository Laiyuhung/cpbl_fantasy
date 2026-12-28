-- #484：玩家戰績分每日結算的排程。可重複執行。還原：supabase/rollbacks/rollback_rating_settle_schedule.sql
--
-- 結算邏輯在網站（src/lib/server/domains/rating，公式只有 src/lib/shared/rating.js 一份），資料庫只負責「每天叫一次」：
-- rating_settle_tick() 用 pg_net 呼叫 /api/cron/rating-settle（與 notify-push 同一套做法：Vault 的 cpbl_app_url／cpbl_cron_secret）。
-- 結果由網站端寫進 cron_business_runs（jobname = 'rating-settle'）；pg_net 是非同步的，這支函式只回報「請求已送出」。
-- 排程每天台灣 01:10（UTC 17:10）：在換日結算 matchup-rollover（00:02）與每日排名刷新（00:30）之後、對戰結束後的隔天。
-- 總開關 system_settings.rating_enabled 預設關閉：沒有這一列或值不是 true，網站端不會結算。
--   啟用（維護者在 2027 賽季開始前自行執行，這支 migration 不會做）：
--     insert into public.system_settings (key, value_bool) values ('rating_enabled', true)
--     on conflict (key) do update set value_bool = excluded.value_bool, updated_at = now();
--   停用：把 value_bool 改成 false（已寫入的戰績分保留，只是停止更新）。

create or replace function public.rating_settle_tick()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_url text; v_secret text; v_req bigint;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'cpbl_app_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cpbl_cron_secret';
  if v_url is null or v_secret is null then raise exception '找不到 Vault 設定 cpbl_app_url／cpbl_cron_secret'; end if;
  select net.http_get(
    url := v_url || '/api/cron/rating-settle',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 60000
  ) into v_req;
  return '已送出請求 #' || v_req;
end $$;
revoke all on function public.rating_settle_tick() from public, anon, authenticated;
comment on function public.rating_settle_tick() is '每天呼叫一次網站的 /api/cron/rating-settle（玩家戰績分結算）；排程 rating-settle 呼叫';

do $$
begin
  if exists (select 1 from cron.job where jobname = 'rating-settle') then
    perform cron.unschedule('rating-settle');
  end if;
  perform cron.schedule('rating-settle', '10 17 * * *', 'select public.rating_settle_tick();');
end $$;

insert into public.schema_migrations (version) values ('20270168_rating_settle_schedule') on conflict do nothing;
