-- ============================================================================
-- 模擬「今天的數據」：一支搞定 ① 官網爬取資料（cpbl_game_boxscores）＋ ② 登錄好的成績（batting_stats／pitching_stats／比分／stats_entry_log）
-- 前提：已執行過 sim_season_generate.sql（有 game_no>=9001、remark='SIM_SEASON' 的模擬賽程）與 sim_game_stats.sql（有 sim_game_stats 函式）。
-- 貼到 Supabase SQL Editor 執行；可重複執行，已經補過的場次不會動。
--
--   ② select sim_game_stats();            -- 補到台灣時間今天（含今天）：隨機比分＋雙方球員假成績；game_uuid、team 都寫入，後台數據登錄頁認得「已登錄」
--   ① select sim_boxscores_fill();        -- 依②的成績，為還沒有逐局數據的模擬場次補一筆 cpbl_game_boxscores（模擬爬取結果）
--   ③ select update_matchup_scores();     -- 重算對戰比分，讓存的比分跟最新數據一致
--      · 逐局比分加總＝賽程比分；打者／投手欄位與登錄成績一致；沒有逐打席紀錄（atBats 空陣列、sim = true）
--      · finished = true，排程不會再去官網抓這些場次；只寫 season 2026／一軍／game_no >= 9001，不碰真實場次
--   快轉：select sim_game_stats('2026-12-20'); select sim_boxscores_fill('2026-12-20');
--
-- 還原（今天這幾場）：
--   delete from public.cpbl_game_boxscores where season = 2026 and kind_code = 'A' and game_no >= 9001 and game_date = '<日期>';
--   整體清除：supabase/sim/sim_season_cleanup.sql；drop function if exists public.sim_boxscores_fill(date);
-- ============================================================================

create or replace function public.sim_boxscores_fill(p_until date default null)
returns text language plpgsql as $fn$
declare
  v_until date := coalesce(p_until, (now() at time zone 'Asia/Taipei')::date);
  gm record;
  v_away jsonb; v_home jsonb; v_bat jsonb; v_pit jsonb;
  v_n int := 0;
begin
  for gm in
    select s.* from public.cpbl_schedule s
     where s.game_no >= 9001 and s.remark = 'SIM_SEASON' and not s.is_postponed
       and s.date <= v_until and s.home_team_score is not null and s.away_team_score is not null
       and exists (select 1 from public.batting_stats b where b.game_uuid = s.uuid)
       and not exists (select 1 from public.cpbl_game_boxscores x
                        where x.season = 2026 and x.kind_code = 'A' and x.game_no = s.game_no)
     order by s.date, s.game_no
  loop
    -- 兩隊的逐局比分（每分隨機落在 1～9 局）、安打、失誤
    select jsonb_build_object(
             'teamCode', 'SIM_' || gm.away, 'teamName', gm.away, 'visitingHomeType', 1,
             'runs', gm.away_team_score,
             'hits', coalesce((select sum(hits) from public.batting_stats where game_uuid = gm.uuid and team = gm.away), 0),
             'errors', 0,
             'innings', (select jsonb_agg(coalesce(c.n, 0) order by i)
                           from generate_series(1, 9) i
                           left join (select inn, count(*) n
                                        from (select ceil(random() * 9)::int inn from generate_series(1, gm.away_team_score)) q
                                       group by inn) c on c.inn = i))
      into v_away;
    select jsonb_build_object(
             'teamCode', 'SIM_' || gm.home, 'teamName', gm.home, 'visitingHomeType', 2,
             'runs', gm.home_team_score,
             'hits', coalesce((select sum(hits) from public.batting_stats where game_uuid = gm.uuid and team = gm.home), 0),
             'errors', 0,
             'innings', (select jsonb_agg(coalesce(c.n, 0) order by i)
                           from generate_series(1, 9) i
                           left join (select inn, count(*) n
                                        from (select ceil(random() * 9)::int inn from generate_series(1, gm.home_team_score)) q
                                       group by inn) c on c.inn = i))
      into v_home;

    -- 打者（依隊伍分組排棒次）
    select coalesce(jsonb_agg(jsonb_build_object(
             'name', b.name, 'role', '先發', 'starter', true, 'positions', jsonb_build_array(b.position),
             'playerCode', b.player_id::text, 'uniformNo', '', 'battingOrder', b.ord,
             'visitingHomeType', case when b.team = gm.away then 1 else 2 end,
             'appearance', b.ab + b.walks + b.hbp + b.sacrifice_flies + b.sacrifice_bunts,
             'plate_appearances', b.ab + b.walks + b.hbp + b.sacrifice_flies + b.sacrifice_bunts,
             'at_bats', b.ab, 'runs', b.runs, 'hits', b.hits, 'rbis', b.rbis,
             'singles', b.hits - b.doubles - b.triples - b.home_runs,
             'doubles', b.doubles, 'triples', b.triples, 'home_runs', b.home_runs,
             'total_bases', b.hits + b.doubles + 2 * b.triples + 3 * b.home_runs,
             'walks', b.walks, 'ibb', b.ibb, 'hbp', b.hbp, 'strikeouts', b.strikeouts,
             'sacrifice_bunts', b.sacrifice_bunts, 'sacrifice_flies', b.sacrifice_flies,
             'stolen_bases', b.stolen_bases, 'caught_stealing', b.caught_stealing,
             'double_plays', b.double_plays, 'errors', b.errors, 'season_avg', null, 'is_mvp', false,
             'atBats', '[]'::jsonb
           ) order by (b.team = gm.away) desc, b.ord), '[]'::jsonb)
      into v_bat
      from (select s.*, s.at_bats as ab,
                   row_number() over (partition by s.team order by s.id) as ord
              from public.batting_stats s where s.game_uuid = gm.uuid) b;

    -- 投手
    select coalesce(jsonb_agg(jsonb_build_object(
             'name', p.name, 'role', p.position, 'order', p.ord, 'playerCode', p.player_id::text, 'uniformNo', '',
             'visitingHomeType', case when p.team = gm.away then 1 else 2 end,
             'outs', floor(p.ip::numeric) * 3 + round((p.ip::numeric - floor(p.ip::numeric)) * 10),
             'innings_pitched', p.innings_pitched, 'batters_faced', p.batters_faced,
             'pitches_thrown', p.pitches_thrown, 'strikes_thrown', p.strikes_thrown,
             'hits_allowed', p.hits_allowed, 'home_runs_allowed', p.home_runs_allowed,
             'walks', p.walks, 'ibb', p.ibb, 'hbp', p.hbp, 'strikeouts', p.strikeouts,
             'wild_pitches', p.wild_pitches, 'balks', p.balks,
             'runs_allowed', p.runs_allowed, 'earned_runs', p.earned_runs, 'errors', p.errors,
             'complete_game', false, 'shutout', false, 'decision', null,
             'hold', false, 'save', false, 'save_fail', false, 'hold_points', 0, 'max_speed', null, 'is_mvp', false
           ) order by (p.team = gm.away) desc, p.ord), '[]'::jsonb)
      into v_pit
      from (select s.*, s.innings_pitched as ip,
                   row_number() over (partition by s.team order by s.id) as ord
              from public.pitching_stats s where s.game_uuid = gm.uuid) p;

    insert into public.cpbl_game_boxscores (season, kind_code, game_no, game_date, status, status_text, finished, data, fetch_count, fetched_at, finished_at)
    values (2026, 'A', gm.game_no, gm.date, 3, '比賽結束', true,
            jsonb_build_object(
              'sim', true, 'year', 2026, 'kindCode', 'A', 'gameSno', gm.game_no, 'gameDate', gm.date,
              'startTime', gm."time", 'endTime', null, 'field', gm.stadium,
              'status', 3, 'statusText', '比賽結束', 'finished', true, 'stopped', false,
              'away', v_away, 'home', v_home, 'batters', v_bat, 'pitchers', v_pit,
              'winningPitcher', null, 'losingPitcher', null, 'savePitcher', null, 'mvp', null,
              'situation', null, 'recentLog', '[]'::jsonb, 'dayGames', '[]'::jsonb, 'fetchedAt', null),
            1, now(), now())
    on conflict do nothing;
    v_n := v_n + 1;
  end loop;
  return format('模擬官網逐局數據：補了 %s 場（截至 %s）', v_n, v_until);
end
$fn$;

-- 執行（先登錄成績，再補官網逐局數據）
select public.sim_game_stats();
select public.sim_boxscores_fill();
select public.update_matchup_scores();  -- 重算對戰比分（否則存的比分最多落後一小時，與即時統計不一致）
