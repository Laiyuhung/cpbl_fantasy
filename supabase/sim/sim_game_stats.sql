-- ============================================================================
-- 模擬「比賽數據」（休賽季測試用）— 單獨一份：把模擬賽程的比賽補上比分，並替雙方球員塞入假的打擊／投手數據。
-- 前提：已執行過 sim_season_generate.sql（要有 game_no>=9001、remark='SIM_SEASON' 的模擬賽程）。
-- 貼到 Supabase SQL Editor 執行即可，可重複執行：預設「只補還沒有比分的比賽」，已經補過的比分與數據一律不動（每天跑一次，成績一天天累積）。
--   想全部重來才用第二個參數 true（見下方用法）。
-- 清除：執行 supabase/sim/sim_season_cleanup.sql（已含「比賽數據清除」），或單獨執行檔案最下面的清除指令。
--
-- 跟 sim_season_generate.sql 裡的 sim_season_advance() 的差別：
--   · 這支可以指定「補到哪一天」（含當天，快轉用）；每場比賽都會寫進 game_uuid 與 team，
--     後台「數據登錄」頁（stats_entry_log 視圖）會直接認得這些比賽「已登錄」，不用靠日期去猜。
--   · 預設只補新的，不會重複累加，也不會把舊的重洗。
--
-- 做了什麼（只動 cpbl_schedule 的比分、batting_stats、pitching_stats 三張表）：
--   · 每場比賽：隨機比分（不平手）；雙方各 9 位打者（該隊隨機 9 人）＋1 位先發＋2 位中繼
--   · 沒有球員的球隊（找不到打者／投手）就略過那一邊
-- 用法：
--   select sim_game_stats();                 -- 補到台灣時間「今天」為止（含今天）；已經有比分的比賽不動
--   select sim_game_stats('2026-12-20');     -- 一口氣補到指定日期（快轉）
--   select sim_game_stats(null, true);       -- 全部清掉重來（舊的也重新隨機），再補到今天
--   select sim_game_stats('2026-12-04', true); -- 日期早於賽程開始 → 等於全部清空
--
-- ⚠ 本機與正式站共用同一個資料庫：塞下去之後，有加入模擬球員的聯盟（例如 SIM＋日期）的對戰比分、排名、球員頁數據都會跟著動。
--   測完請務必清除。辨識方式：統計 game_date 在 2026-12-01～2027-01-31、或 game_uuid 屬於模擬賽程。
-- ============================================================================

drop function if exists public.sim_game_stats(date);
create or replace function public.sim_game_stats(p_until date default null, p_reset boolean default false)
returns text language plpgsql as $fn$
declare
  v_until date := coalesce(p_until, (now() at time zone 'Asia/Taipei')::date);
  gm record;
  side text;
  team_name text;
  hs int;
  as_ int;
  v_games int := 0;
  v_bat int := 0;
  v_pit int := 0;
  n int;
begin
  -- 1. 只有 p_reset = true 才清掉舊的模擬數據、比分歸零（只動模擬賽程；舊版 sim_season_advance 沒有 game_uuid 的數據用日期範圍清）
  if p_reset then
    delete from public.batting_stats  where game_uuid in (select uuid from public.cpbl_schedule where game_no >= 9001 and remark = 'SIM_SEASON');
    delete from public.pitching_stats where game_uuid in (select uuid from public.cpbl_schedule where game_no >= 9001 and remark = 'SIM_SEASON');
    delete from public.batting_stats  where game_uuid is null and game_date between '2026-12-01' and '2027-01-31';
    delete from public.pitching_stats where game_uuid is null and game_date between '2026-12-01' and '2027-01-31';
    update public.cpbl_schedule set home_team_score = null, away_team_score = null
     where game_no >= 9001 and remark = 'SIM_SEASON' and (home_team_score is not null or away_team_score is not null);
  end if;

  -- 2. 逐場塞數據（只處理還沒有比分的比賽，已經補過的不動）
  for gm in
    select * from public.cpbl_schedule
    where game_no >= 9001 and remark = 'SIM_SEASON' and not is_postponed and date <= v_until and home_team_score is null
    order by date, game_no
  loop
    hs  := floor(random()*9)::int;
    as_ := floor(random()*9)::int;
    if hs = as_ then hs := hs + 1; end if;
    update public.cpbl_schedule set home_team_score = hs, away_team_score = as_ where uuid = gm.uuid;

    foreach side in array array['away','home'] loop
      team_name := case side when 'away' then gm.away else gm.home end;

      -- 打者：該隊隨機 9 人
      insert into public.batting_stats (name, position, at_bats, runs, hits, rbis, doubles, triples, home_runs, double_plays,
        walks, ibb, hbp, strikeouts, sacrifice_bunts, sacrifice_flies, stolen_bases, caught_stealing, errors, avg,
        game_date, is_major, player_id, game_uuid, team)
      select p.name, 'DH', p.ab, floor(random()*1.6)::int, p.hh, floor(random()*1.8)::int, 0, 0,
             least(p.hh, floor(random()*1.3)::int), 0, floor(random()*1.5)::int, 0, 0, floor(random()*2.2)::int, 0, 0,
             case when random() < 0.08 then 1 else 0 end, 0, 0, null,
             gm.date, true, p.player_id, gm.uuid, team_name
      from (
        select q.player_id, q.name, q.ab, least(q.ab, floor(random()*random()*3.2)::int) as hh
        from (select player_id, name, 3 + floor(random()*3)::int as ab
              from public.player_list where team = team_name and batter_or_pitcher = 'batter'
              order by random() limit 9) q
      ) p;
      get diagnostics n = row_count; v_bat := v_bat + n;

      -- 投手：1 先發 + 2 中繼
      insert into public.pitching_stats (name, innings_pitched, batters_faced, pitches_thrown, strikes_thrown, hits_allowed,
        home_runs_allowed, walks, ibb, hbp, strikeouts, wild_pitches, balks, runs_allowed, earned_runs, errors, era, whip,
        game_date, is_major, record, position, player_id, complete_game, game_uuid, team)
      select p.name,
        case when p.rn = 1 then 5 + floor(random()*3)::int else 1 end,
        case when p.rn = 1 then 22 + floor(random()*8)::int else 4 + floor(random()*3)::int end,
        case when p.rn = 1 then 85 + floor(random()*25)::int else 15 + floor(random()*8)::int end,
        case when p.rn = 1 then 55 + floor(random()*15)::int else 9 + floor(random()*5)::int end,
        floor(random()*(case when p.rn = 1 then 7 else 3 end))::int,
        case when random() < 0.1 then 1 else 0 end,
        floor(random()*3)::int, 0, 0,
        floor(random()*(case when p.rn = 1 then 9 else 3 end))::int, 0, 0,
        floor(random()*(case when p.rn = 1 then 5 else 2 end))::int,
        floor(random()*(case when p.rn = 1 then 4 else 2 end))::int,
        0, null, null,
        gm.date, true, null, case when p.rn = 1 then 'SP' else 'RP' end, p.player_id, 0, gm.uuid, team_name
      from (
        select player_id, name, row_number() over () as rn
        from (select player_id, name from public.player_list
              where team = team_name and batter_or_pitcher = 'pitcher' order by random() limit 3) s
      ) p;
      get diagnostics n = row_count; v_pit := v_pit + n;
    end loop;
    v_games := v_games + 1;
  end loop;

  return format('模擬比賽數據：補了 %s 場（截至 %s），打擊 %s 筆、投手 %s 筆', v_games, v_until, v_bat, v_pit);
end
$fn$;

-- 執行：補到今天
select public.sim_game_stats();

-- ----------------------------------------------------------------------------
-- 單獨清除（只清比賽數據；也可以改跑 sim_season_cleanup.sql，裡面已包含這一段）：
--   delete from public.batting_stats  where game_uuid in (select uuid from public.cpbl_schedule where game_no >= 9001 and remark = 'SIM_SEASON')
--                                        or (game_uuid is null and game_date between '2026-12-01' and '2027-01-31');
--   delete from public.pitching_stats where game_uuid in (select uuid from public.cpbl_schedule where game_no >= 9001 and remark = 'SIM_SEASON')
--                                        or (game_uuid is null and game_date between '2026-12-01' and '2027-01-31');
--   update public.cpbl_schedule set home_team_score = null, away_team_score = null where game_no >= 9001 and remark = 'SIM_SEASON';
--   drop function if exists public.sim_game_stats(date, boolean);
-- ----------------------------------------------------------------------------
