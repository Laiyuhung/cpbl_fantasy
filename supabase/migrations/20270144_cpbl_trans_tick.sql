-- #232：升降登錄自動抓取改成獨立的排程入口（/api/cron/cpbl-ingest?mode=trans），不再附在即時同步（mode=live）的請求後面。
-- 順序：先部署新版網站，再執行這支（舊版網站收到 mode=trans 會當成「抓今天」，所以不能先執行）。
-- 判斷放在資料庫：開關關閉、不在任何一場開賽前窗口內、距上次抓取還沒到間隔時，都不會呼叫網站。可重複執行。還原：rollback_cpbl_trans_tick.sql

create or replace function public.cpbl_trans_tick()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.cpbl_live_config%rowtype;
  v_enabled boolean;
  v_blocked timestamptz;
  v_last timestamptz;
  v_has boolean;
  v_url text;
  v_secret text;
  v_req bigint;
begin
  select coalesce(value_bool, false) into v_enabled from public.system_settings where key = 'cpbl_trans_auto';
  if not coalesce(v_enabled, false) then return '升降登錄自動抓取關閉中'; end if;
  select * into c from public.cpbl_live_config where id = 1;
  if not found then return '沒有即時同步設定'; end if;

  select blocked_until into v_blocked from public.cpbl_scrape_state where key = 'box';
  if v_blocked is not null and v_blocked > now() then return '官網擋住中，暫停到 ' || v_blocked::text; end if;

  -- 現在是否在某場開賽前 pre_minutes 分鐘內（和網站端 planTrans 相同；二軍由網站端再排除）
  select exists (
    select 1 from public.cpbl_schedule s
    where s.time is not null and not coalesce(s.is_postponed, false) and coalesce(s.remark, '') <> 'SIM_SEASON'
      and s.time - make_interval(mins => c.pre_minutes) <= now()
      and s.time > now()
  ) into v_has;
  if not v_has then return '現在不在任何一場開賽前的窗口內'; end if;

  -- 距上次抓取不到間隔（保留 25 秒誤差，和網站端一致）就先不叫
  select updated_at into v_last from public.cpbl_scrape_state where key = 'trans_last';
  if v_last is not null and now() < v_last + make_interval(mins => c.pre_interval_min) - interval '25 seconds' then
    return '距離上次抓取不到 ' || c.pre_interval_min || ' 分鐘';
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'cpbl_app_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cpbl_cron_secret';
  if v_url is null or v_secret is null then raise exception '找不到 Vault 設定 cpbl_app_url／cpbl_cron_secret（先執行 20261205 第 1 步）'; end if;

  select net.http_get(
    url := v_url || '/api/cron/cpbl-ingest?mode=trans',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 60000
  ) into v_req;
  return '已送出請求 #' || v_req;
end $$;
revoke all on function public.cpbl_trans_tick() from public, anon, authenticated;

select cron.unschedule('cpbl-trans-tick') where exists (select 1 from cron.job where jobname = 'cpbl-trans-tick');
select cron.schedule('cpbl-trans-tick', '* * * * *', $$select public.cpbl_trans_tick()$$);

insert into public.schema_migrations (version) values ('20270144_cpbl_trans_tick') on conflict do nothing;
