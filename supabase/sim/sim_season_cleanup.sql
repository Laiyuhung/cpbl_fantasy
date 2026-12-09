-- ============================================================================
-- 模擬賽季 — 一鍵清除（對應 sim_season_generate.sql）。貼到 Supabase SQL Editor 執行，可重複執行。
-- 刪掉：
--   · 測試聯盟：名稱是 SIM＋數字（例如 SIM1205），或賽程落在模擬期間（2026-12-01～2027-01-31）的聯盟，
--     連同它的成員、選秀、名單、對戰、交易、排名、waiver…等所有資料（大部分資料表會跟著聯盟一起刪，
--     沒有外鍵連動的資料表另外清）。不會動到封存的歷史賽季（archived_*）。
--   · 模擬比賽數據（sim_game_stats.sql）與函式 sim_game_stats
--   · 假賽程 game_no>=9001、假統計（game_date 在 2026-12-01～2027-01-31）
--   · 舊表週 schedule_date／add_date 的 week_id>=9001
--   · schedule_week 的測試賽季（season = 2099 且 label = 'SIM'）→ 建立聯盟頁的日期自動回到真正的賽季（2027.3.27 起）
--   · 模擬的中職升降（real_life_transactions 裡 notes 以 SIM_STATUS 開頭的列；球員狀態由觸發器自動重算）
--   · 函式 sim_season_advance 與（若有啟用）pg_cron 排程
-- 真正賽季（2027）與其他真實資料不會被動到。最後一段查詢會列出清除後各項剩餘筆數（都應該是 0）。
-- ============================================================================
do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'sim-season-advance';
  end if;
end $$;

-- 測試聯盟與它的所有資料
do $$
declare
  ids uuid[];
  t record;
begin
  select coalesce(array_agg(distinct league_id), '{}') into ids from (
    select league_id from public.league_settings where league_name ~ '^SIM[0-9]+$'
    union
    select league_id from public.league_schedule where week_start between '2026-12-01' and '2027-01-31'
  ) x;

  if cardinality(ids) > 0 then
    -- 這兩張沒有 ON DELETE CASCADE，要先刪
    delete from public.league_draft_reset where league_id = any(ids);
    delete from public.test_league        where league_id = any(ids);
    -- 其餘的資料表（成員、選秀、名單、對戰、交易、排名…）都是 ON DELETE CASCADE，會跟著聯盟一起刪
    delete from public.league_settings    where league_id = any(ids);
    -- 沒有外鍵連動、但有 league_id 欄位的資料表：把殘留的列清掉（歷史封存 archived_* 不動）
    for t in
      select c.table_name
      from information_schema.columns c
      join information_schema.tables tb on tb.table_schema = c.table_schema and tb.table_name = c.table_name
      where c.table_schema = 'public' and c.column_name = 'league_id' and tb.table_type = 'BASE TABLE'
        and c.table_name not like 'archived\_%'
        and c.table_name <> 'league_quota_ledger'   -- 建立聯盟額度的帳，不動
    loop
      execute format('delete from public.%I where league_id = any($1)', t.table_name) using ids;
    end loop;
  end if;
  raise notice '已清除 % 個測試聯盟', cardinality(ids);
end $$;

-- 模擬聯盟的假玩家（sim_season_generate.sql 建立的 sim_bot*@sim.invalid）
delete from public.managers where email_address like '%@sim.invalid';

-- 模擬比賽數據（sim_game_stats.sql 塞的有 game_uuid 指向模擬賽程；舊版 sim_season_advance 的沒有，用日期範圍清）。數據要先刪，才刪得掉賽程
delete from public.batting_stats  where game_uuid in (select uuid from public.cpbl_schedule where game_no >= 9001 or remark = 'SIM_SEASON');
delete from public.pitching_stats where game_uuid in (select uuid from public.cpbl_schedule where game_no >= 9001 or remark = 'SIM_SEASON');
delete from public.batting_stats  where game_date between '2026-12-01' and '2027-01-31';
delete from public.pitching_stats where game_date between '2026-12-01' and '2027-01-31';
delete from public.cpbl_schedule  where game_no >= 9001 or remark = 'SIM_SEASON';
delete from public.schedule_date       where week_id >= 9001;
delete from public.add_date            where week_id >= 9001;
delete from public.schedule_week       where season = 2099 and label = 'SIM';
drop function if exists public.sim_season_advance(date);
drop function if exists public.sim_game_stats(date);
drop function if exists public.sim_game_stats(date, boolean);

-- 模擬「中職真實升降」（sim_status_moves.sql 寫入的，notes 以 SIM_STATUS 開頭）
-- 刪除時觸發器 trg_sync_cpbl_status 會自動重算球員狀態（沒有其他紀錄的球員回到 UNREGISTERED）；真實的升降紀錄不會動到。
delete from public.real_life_transactions where notes like 'SIM_STATUS%';

-- 清除後的剩餘筆數（都應該是 0）
select
  (select count(*) from public.league_settings where league_name ~ '^SIM[0-9]+$')                                  as sim_leagues,
  (select count(distinct league_id) from public.league_schedule where week_start between '2026-12-01' and '2027-01-31') as leagues_on_sim_weeks,
  (select count(*) from public.cpbl_schedule where remark = 'SIM_SEASON' or game_no >= 9001)                    as sim_games,
  (select count(*) from public.batting_stats where game_date between '2026-12-01' and '2027-01-31')            as sim_batting_rows,
  (select count(*) from public.pitching_stats where game_date between '2026-12-01' and '2027-01-31')           as sim_pitching_rows,
  (select count(*) from public.schedule_date where week_id >= 9001)                                                  as legacy_weeks,
  (select count(*) from public.add_date where week_id >= 9001)                                                       as legacy_add_weeks,
  (select count(*) from public.schedule_week where season = 2099 and label = 'SIM')                                  as schedule_week_sim,
  (select count(*) from public.real_life_transactions where notes like 'SIM_STATUS%')                                  as sim_status_rows;
