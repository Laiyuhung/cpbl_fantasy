-- ============================================================================
-- 模擬賽季（休賽季測試用）— 一鍵生成測試資料（賽程、週次、假成績、模擬聯盟＋假玩家）
-- 貼到 Supabase SQL Editor 執行一次即可（可重複執行，會先清掉舊的模擬資料與模擬聯盟再重建）。
-- 清掉：執行 supabase/sim/sim_season_cleanup.sql（一鍵清除，連測試聯盟一起刪）。
--
-- 做了什麼（日期用 2026-12～2027-01；真實賽季是 2027-03-27 開打，2026 賽季已結束，不會衝突）：
--   1. cpbl_schedule：2026-12-05～2027-01-03 每天 3 場假比賽，game_no 9001 起、remark='SIM_SEASON'
--   2. schedule_week：測試賽季（season = 2099、label = 'SIM'）10 個對戰週＋10 個異動週，每週 3 天（12/5–7、8–10 … 1/1–3）
--      → 建立聯盟頁的「開始計分日」是取自 schedule_week 對戰週前 4 週：測試賽季還沒結束時會看到測試日期（12/5、12/8、12/11、12/14），
--        季後賽開始日可選 12/29、12/26、12/23；清除之後自動回到真正的賽季（2027.3.27 起）
--   3. schedule_date／add_date：同樣的 10 週（week_id 9001 起）。還沒搬到 schedule_week 的功能（異動、陣容、對戰…）仍讀這兩張舊表
--   4. 模擬聯盟 SIM＋月日（例如 SIM1205）：6 隊，你是 Commissioner、4 位假玩家、剩 1 個位子給你的另一個帳號（網址在最後的查詢結果：/league/<ID>/join）
--   5. 函式 sim_season_advance()：把「已過的」模擬比賽補上比分，並替雙方球員產生假的 batting_stats／pitching_stats
--      → 想讓資料「隨真實時間一天天長出來」就每天跑一次（下方有可選的 pg_cron，預設不啟用）；想快轉就帶日期參數
--
-- 用法：
--   select sim_season_advance();                    -- 依今天日期補到今天為止
--   select sim_season_advance('2027-01-04');        -- 一口氣補到指定日期（快轉）
-- 流程：跑這支 → 用另一個帳號打開 /league/<ID>/join 加入 → 你的帳號進聯盟選秀 → sim_season_advance 長成績 → 測 matchup／standings／waiver／trade → 測完跑 sim_season_cleanup.sql。
-- 也可以不用模擬聯盟，直接在網站「建立聯盟」（日期會是測試賽季）。
--
-- 辨識方式：賽程 game_no>=9001；舊表週 week_id>=9001；schedule_week 的 season=2099 且 label='SIM'；統計 game_date 在 2026-12-01～2027-01-31。
-- 2026 年底～2027 年初前務必清掉，並記在 CHECKLIST.md。
-- ============================================================================

-- 先清掉舊的模擬資料（讓這支可重複執行）
delete from public.batting_stats  where game_date between '2026-12-01' and '2027-01-31';
delete from public.pitching_stats where game_date between '2026-12-01' and '2027-01-31';
delete from public.cpbl_schedule  where game_no >= 9001 or remark = 'SIM_SEASON';
delete from public.schedule_date       where week_id >= 9001;
delete from public.add_date            where week_id >= 9001;
delete from public.schedule_week       where season = 2099 and label = 'SIM';

-- 1) 假賽程：12/5～1/3，每天 3 場（六隊輪流，同一天六隊各打一場）
do $$
declare
  teams text[] := array['統一獅','中信兄弟','樂天桃猿','富邦悍將','味全龍','台鋼雄鷹'];
  stadiums text[] := array['台南','洲際','桃園','新莊','天母','澄清湖'];
  d date; i int := 0; g int; n int := 9000; a int; h int; t int;
begin
  for d in select x::date from generate_series('2026-12-05'::timestamp, '2027-01-03'::timestamp, interval '1 day') x loop
    for g in 0..2 loop
      a := (g + i) % 6;
      h := (g + 3 + i) % 6;
      if i % 2 = 1 then t := a; a := h; h := t; end if;
      n := n + 1;
      insert into public.cpbl_schedule (date, game_no, time, away, home, stadium, is_postponed, remark, major_game, stage)
      values (d, n, ((d + time '18:35') at time zone 'Asia/Taipei'), teams[a+1], teams[h+1], stadiums[h+1], false, 'SIM_SEASON', true, 'regular_season');
    end loop;
    i := i + 1;
  end loop;
end $$;

-- 2) fantasy 週：每 3 天一週（12/5–7、8–10 … 1/1–3）
--    2a) schedule_week：測試賽季（season 2099、label 'SIM'；用 2099 是為了日後把 2026 真實週次搬進 schedule_week 時不會撞到主鍵）。對戰週與異動週的週次與日期相同，異動週標示屬於哪個對戰週。
insert into public.schedule_week (season, kind, week_id, week_start, week_end, label, matchup_week_id)
select 2099, 'matchup', w, ('2026-12-05'::date + (w-1)*3), ('2026-12-05'::date + (w-1)*3 + 2), 'SIM', null
from generate_series(1, 10) w;
insert into public.schedule_week (season, kind, week_id, week_start, week_end, label, matchup_week_id)
select 2099, 'add', w, ('2026-12-05'::date + (w-1)*3), ('2026-12-05'::date + (w-1)*3 + 2), 'SIM', w
from generate_series(1, 10) w;
--    2b) 舊表（還沒搬到 schedule_week 的功能仍讀這兩張）
insert into public.schedule_date (week_id, week_start, week_end)
select 9000 + w, ('2026-12-05'::date + (w-1)*3), ('2026-12-05'::date + (w-1)*3 + 2)
from generate_series(1, 10) w;
insert into public.add_date (week_id, start, "end")
select 9000 + w, ('2026-12-05'::date + (w-1)*3), ('2026-12-05'::date + (w-1)*3 + 2)
from generate_series(1, 10) w;

-- 3) 補資料函式
create or replace function public.sim_season_advance(p_today date default null)
returns text language plpgsql as $fn$
declare
  tw_now timestamp := (now() at time zone 'Asia/Taipei');
  today date := coalesce(p_today, tw_now::date);
  gm record;
  side text;
  team_name text;
  played int := 0;
  hs int;
  as_ int;
begin
  for gm in
    select * from public.cpbl_schedule
    where game_no >= 9001 and remark = 'SIM_SEASON' and home_team_score is null
      and (date < today or (p_today is null and date = today and tw_now::time >= time '22:30'))
    order by date, game_no
  loop
    hs := floor(random()*9)::int;
    as_ := floor(random()*9)::int;
    if hs = as_ then hs := hs + 1; end if;
    update public.cpbl_schedule set home_team_score = hs, away_team_score = as_ where uuid = gm.uuid;

    foreach side in array array['away','home'] loop
      team_name := case side when 'away' then gm.away else gm.home end;

      -- 打者：該隊隨機 9 人
      insert into public.batting_stats (name, position, at_bats, runs, hits, rbis, doubles, triples, home_runs, double_plays,
        walks, ibb, hbp, strikeouts, sacrifice_bunts, sacrifice_flies, stolen_bases, caught_stealing, errors, avg, game_date, is_major, player_id)
      select p.name, 'DH', p.ab, floor(random()*1.6)::int, p.hh, floor(random()*1.8)::int, 0, 0,
             least(p.hh, floor(random()*1.3)::int), 0, floor(random()*1.5)::int, 0, 0, floor(random()*2.2)::int, 0, 0,
             case when random() < 0.08 then 1 else 0 end, 0, 0, null, gm.date, true, p.player_id
      from (
        select q.player_id, q.name, q.ab, least(q.ab, floor(random()*random()*3.2)::int) as hh
        from (select player_id, name, 3 + floor(random()*3)::int as ab
              from public.player_list where team = team_name and batter_or_pitcher = 'batter'
              order by random() limit 9) q
      ) p;

      -- 投手：1 先發 + 2 中繼
      insert into public.pitching_stats (name, innings_pitched, batters_faced, pitches_thrown, strikes_thrown, hits_allowed,
        home_runs_allowed, walks, ibb, hbp, strikeouts, wild_pitches, balks, runs_allowed, earned_runs, errors, era, whip,
        game_date, is_major, record, position, player_id, complete_game)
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
        gm.date, true, null, case when p.rn = 1 then 'SP' else 'RP' end, p.player_id, 0
      from (
        select player_id, name, row_number() over () as rn
        from (select player_id, name from public.player_list
              where team = team_name and batter_or_pitcher = 'pitcher' order by random() limit 3) s
      ) p;
    end loop;
    played := played + 1;
  end loop;
  return format('模擬賽季：已補 %s 場（截至 %s）', played, today);
end
$fn$;

-- 先補到今天（12/5 開打，12/6 起每天跑一次就會長出前一天的資料）
select public.sim_season_advance();

-- （可選）自動每天補一次，台灣 00:10 = UTC 16:10。要啟用就取消註解；cleanup 會一併 unschedule。
-- select cron.schedule('sim-season-advance', '10 16 * * *', $$select public.sim_season_advance();$$);

-- 4) 模擬聯盟：6 隊 Head-to-Head、Live Draft、pre-draft。你（v_me）是 Commissioner，另外 4 位是假玩家（sim_bot1~4@sim.invalid，沒有密碼不能登入），剩 1 個位子給你的另一個帳號
--    自己從 /league/<聯盟ID>/join 加入（聯盟 ID 在最後一個查詢）。要換 Commissioner 就改 v_me。不會動到建立聯盟的額度。
--    聯盟週次對應測試賽季：例行賽 Week 1–5（12/8–12/22）→ Makeup（12/23–25）→ Semifinal（12/26–28）→ Final（12/29–31）；開始計分日 2026.12.8、季後賽開始日 2026.12.23
do $$
declare
  v_me uuid := '01e7df27-adba-4bd7-9e01-65a1ea068e74';   -- ← 你的 manager_id（Commissioner）
  v_me_name text;
  v_name text := 'SIM' || to_char(now() at time zone 'Asia/Taipei', 'MMDD');
  v_league uuid;
  v_draft timestamptz;
  v_bot uuid;
  i int;
  r record;
begin
  select name into v_me_name from public.managers where manager_id = v_me;
  if v_me_name is null then raise exception '找不到 manager_id %，請改上面的 v_me', v_me; end if;
  if not exists (select 1 from public.schedule_week where season = 2099 and label = 'SIM') then
    raise exception '還沒有測試賽季，請先執行 sim_season_generate.sql';
  end if;

  -- 清掉舊的模擬聯盟與假玩家（讓這支可重複執行；只刪名稱 SIM＋數字的聯盟與 @sim.invalid 的玩家）
  delete from public.league_draft_reset where league_id in (select league_id from public.league_settings where league_name ~ '^SIM[0-9]+$');
  delete from public.test_league        where league_id in (select league_id from public.league_settings where league_name ~ '^SIM[0-9]+$');
  delete from public.league_settings    where league_name ~ '^SIM[0-9]+$';
  delete from public.managers           where email_address like '%@sim.invalid';

  -- 選秀時間：30 分鐘後的第一個整點／半點，同一時段最多 2 個聯盟
  v_draft := to_timestamp(ceil(extract(epoch from now() + interval '30 minutes') / 1800) * 1800);
  while (select count(*) from public.league_settings where draft_type = 'Live Draft' and live_draft_time = v_draft) >= 2 loop
    v_draft := v_draft + interval '30 minutes';
  end loop;

  insert into public.league_settings (
    league_name, draft_type, live_draft_pick_time, live_draft_time, max_teams, scoring_type,
    trade_end_date, max_acquisitions_per_week,
    waiver_players_unfreeze_time, allow_injured_to_injury_slot, post_draft_players_unfreeze_time,
    trade_review, trade_reject_time, trade_reject_percentage,
    min_innings_pitched_per_week, roster_positions, foreigner_on_team_limit, foreigner_active_limit,
    start_scoring_on, batter_stat_categories, pitcher_stat_categories,
    playoffs, playoffs_start, playoff_tie_breaker, playoff_reseeding, lock_eliminated_teams,
    make_league_publicly_viewable, invite_permissions
  ) values (
    v_name, 'Live Draft', '30 Seconds', v_draft, 6, 'Head-to-Head',
    'August 8, 2027', '6',
    '1 day', 'No', '1 day',
    'No review', null, null,
    '0',
    '{"C":1,"1B":1,"2B":1,"3B":1,"SS":1,"CI":0,"MI":0,"LF":0,"CF":0,"RF":0,"OF":3,"Util":1,"SP":2,"RP":2,"P":2,"BN":3,"Minor":1}'::jsonb,
    4, 3,
    '2026.12.8',
    '["Home Runs (HR)","Runs (R)","Runs Batted In (RBI)","Stolen Bases (SB)","Batting Average (AVG)","On-base + Slugging Percentage (OPS)"]'::jsonb,
    '["Wins (W)","Saves + Holds (SV+HLD)","Strikeouts (K)","Quality Starts (QS)","Earned Run Average (ERA)","(Walks + Hits)/ Innings Pitched (WHIP)"]'::jsonb,
    '4 teams - 2 weeks', '2026.12.23', 'Higher seed wins', 'Yes', 'Yes',
    'No', 'Commissioner Only'
  ) returning league_id into v_league;

  -- 標成測試聯盟：不計入球員持有率、不出現在公開聯盟列表，只有聯盟成員與網站管理員看得到
  insert into public.test_league (league_id) values (v_league) on conflict do nothing;

  insert into public.league_statuses (league_id, status) values (v_league, 'pre-draft');

  -- 成員：你（Commissioner）＋4 位假玩家，剩 1 位子
  insert into public.league_members (league_id, manager_id, nickname, role) values (v_league, v_me, v_me_name, 'Commissioner');
  for i in 1..4 loop
    insert into public.managers (name, email_address, email_verified, must_change_password)
    values ('模擬玩家' || i, 'sim_bot' || i || '@sim.invalid', true, false)
    returning manager_id into v_bot;
    insert into public.league_members (league_id, manager_id, nickname, role) values (v_league, v_bot, '模擬玩家' || i, 'member');
  end loop;

  -- 聯盟週次（對應測試賽季 schedule_week 的對戰週）：例行賽 → 補賽週 → 季後賽 2 週
  i := 0;
  for r in
    select week_start, week_end from public.schedule_week
    where season = 2099 and label = 'SIM' and kind = 'matchup'
      and week_start >= date '2026-12-08' and week_start < date '2026-12-23'
    order by week_start
  loop
    i := i + 1;
    insert into public.league_schedule (league_id, week_number, week_type, week_start, week_end, week_label)
    values (v_league, i, 'regular_season', r.week_start, r.week_end, 'Week ' || i);
  end loop;
  i := i + 1;
  insert into public.league_schedule (league_id, week_number, week_type, week_start, week_end, week_label)
  select v_league, i, 'makeup', week_start, week_end, 'Makeup Week'
  from public.schedule_week where season = 2099 and label = 'SIM' and kind = 'matchup' and week_start = date '2026-12-23';
  for r in
    select week_start, week_end, row_number() over (order by week_start) as n from public.schedule_week
    where season = 2099 and label = 'SIM' and kind = 'matchup'
      and week_start > date '2026-12-23' and week_start <= date '2026-12-29'
    order by week_start
  loop
    i := i + 1;
    insert into public.league_schedule (league_id, week_number, week_type, week_start, week_end, week_label)
    values (v_league, i, 'playoffs', r.week_start, r.week_end, case r.n when 1 then 'Semifinal' else 'Final' end);
  end loop;

  raise notice '已建立 %（%），選秀時間（台灣）：%', v_name, v_league, to_char(v_draft at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI');
end $$;

-- 結果摘要（應該是：假比賽 90 場、舊表週 10＋10、schedule_week 測試週 10＋10）
select
  (select count(*) from public.cpbl_schedule where remark = 'SIM_SEASON')            as sim_games,
  (select count(*) from public.schedule_date where week_id >= 9001)                       as legacy_schedule_date_weeks,
  (select count(*) from public.add_date where week_id >= 9001)                            as legacy_add_date_weeks,
  (select count(*) from public.schedule_week where season = 2099 and label = 'SIM' and kind = 'matchup') as schedule_week_matchup,
  (select count(*) from public.schedule_week where season = 2099 and label = 'SIM' and kind = 'add')     as schedule_week_add;

-- 模擬聯盟：ID 與加入網址
select ls.league_id, ls.league_name, '/league/' || ls.league_id || '/join' as join_path,
       to_char(ls.live_draft_time at time zone 'Asia/Taipei', 'YYYY-MM-DD HH24:MI') as draft_time_taiwan,
       (select count(*) from public.league_members m where m.league_id = ls.league_id) as members_of_6,
       (select count(*) from public.league_schedule s where s.league_id = ls.league_id) as schedule_weeks
from public.league_settings ls where ls.league_name ~ '^SIM[0-9]+$';
