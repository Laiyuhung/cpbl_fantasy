-- 還原 20261209_merge_cpbl_schedule.sql：舊表改回 cpbl_schedule_2026、刪掉合併進 cpbl_schedule 的那 719 筆、外鍵與函式改回去。
-- 注意：合併之後、還原之前，透過相容視圖新增到 cpbl_schedule 的 2026 賽程（若有）會一起被刪掉；2027 年的正式賽程不受影響。
-- 還原後程式也要退回舊版（改讀 cpbl_schedule_2026）。
begin;

drop view if exists public.cpbl_schedule_2026;
alter table public.cpbl_schedule_2026_archive rename to cpbl_schedule_2026;

-- 外鍵先改回舊表（不然刪除新表資料時會連帶刪掉 stats_entry_log）
alter table public.stats_entry_log drop constraint if exists stats_entry_log_game_uuid_fkey;
alter table public.stats_entry_log add constraint stats_entry_log_game_uuid_fkey
  foreign key (game_uuid) references public.cpbl_schedule_2026 (uuid) on delete cascade;

delete from public.cpbl_schedule n where exists (select 1 from public.cpbl_schedule_2026 o where o.uuid = n.uuid);

-- 函式
do $$
declare f text; d text; nd text;
begin
  foreach f in array array['process_accepted_trades', 'process_daily_waivers', 'sim_season_advance'] loop
    select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = f;
    nd := regexp_replace(d, '\mcpbl_schedule\M(?!_)', 'cpbl_schedule_2026', 'g');
    if nd <> d then execute nd; end if;
  end loop;
end $$;

-- cpbl_backfill_tick：還原成合併前的原始定義（兩張表 union all）
CREATE OR REPLACE FUNCTION public.cpbl_backfill_tick()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_missing integer;
  v_blocked timestamptz;
  v_url text;
  v_secret text;
  v_req bigint;
begin
  -- 還有幾場沒補：賽程表有比分、不是延賽，而且資料庫還沒有「已結束」的紀錄（跟網站的判斷一樣）
  select count(*) into v_missing
  from (
    select distinct extract(year from s.date)::int as season,
           case when s.stage = 'spring_training' then 'G' when s.major_game is false then 'D' else 'A' end as kind_code,
           s.game_no
    from (
      select date, game_no, stage, major_game, is_postponed, away_team_score, home_team_score from public.cpbl_schedule_2026
      union all
      select date, game_no, stage, major_game, is_postponed, away_team_score, home_team_score from public.cpbl_schedule
    ) s
    where not s.is_postponed and s.away_team_score is not null and s.home_team_score is not null
  ) p
  where not exists (
    select 1 from public.cpbl_game_boxscores b
    where b.season = p.season and b.kind_code = p.kind_code and b.game_no = p.game_no and b.finished
  );

  if v_missing = 0 then
    perform cron.unschedule('cpbl-backfill-one');   -- 全部補完，自動停止
    return '全部補完，已停止排程';
  end if;

  -- 官網擋住期間（斷路器）不要再打
  select blocked_until into v_blocked from public.cpbl_scrape_state where key = 'box';
  if v_blocked is not null and v_blocked > now() then
    return '官網暫時擋住，暫停到 ' || v_blocked::text || '（還剩 ' || v_missing || ' 場）';
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'cpbl_app_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cpbl_cron_secret';
  if v_url is null or v_secret is null then raise exception '找不到 Vault 設定 cpbl_app_url／cpbl_cron_secret，請先執行第 1 步'; end if;

  -- 請網站補 1 場（非同步送出；結果看 net._http_response）
  select net.http_get(
    url := v_url || '/api/cron/cpbl-ingest?mode=backfill&limit=1',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 30000
  ) into v_req;

  return '已送出請求 #' || v_req || '（還剩 ' || v_missing || ' 場）';
end $function$;

commit;
