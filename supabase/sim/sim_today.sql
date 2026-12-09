-- ============================================================================
-- 模擬「今天的數據」：一支搞定 ① 官網爬取資料（cpbl_game_boxscores）＋ ② 登錄好的成績（batting_stats／pitching_stats／比分／stats_entry_log）
-- 前提：已執行過 sim_season_generate.sql（有 game_no>=9001、remark='SIM_SEASON' 的模擬賽程）與 sim_game_stats.sql（有 sim_game_stats 函式）。
-- 貼到 Supabase SQL Editor 執行；可重複執行，已經補過的場次不會動。
--
--   ② select sim_game_stats();            -- 補到台灣時間今天（含今天）：隨機比分＋雙方球員假成績；game_uuid、team 都寫入，後台數據登錄頁認得「已登錄」
--   ① select sim_boxscores_fill();        -- 依②的成績，為還沒有逐局數據的模擬場次補一筆 cpbl_game_boxscores（模擬爬取結果）
--   ②½ select sim_boxscores_atbats();    -- 為已補過、還沒有逐打席的模擬場次補上逐打席（新補的場次本來就會帶）
--   ③ select update_matchup_scores();     -- 重算對戰比分，讓存的比分跟最新數據一致
--      · 逐局比分加總＝賽程比分；打者／投手欄位與登錄成績一致；逐打席由 sim_fill_atbats 依每人合計成績排出（局數由出局數推算，與逐局比分無關；沒有逐球的轉播紀錄）
--      · finished = true，排程不會再去官網抓這些場次；只寫 season 2026／一軍／game_no >= 9001，不碰真實場次
--   快轉：select sim_game_stats('2026-12-20'); select sim_boxscores_fill('2026-12-20');
--
-- 還原（今天這幾場）：
--   delete from public.cpbl_game_boxscores where season = 2026 and kind_code = 'A' and game_no >= 9001 and game_date = '<日期>';
--   整體清除：supabase/sim/sim_season_cleanup.sql；drop function if exists public.sim_boxscores_fill(date);
-- ============================================================================

-- ───────── 逐打席模擬：依每位打者的合計成績（安打、四壞、三振…）排出打席，格式與官網爬回來的 atBats 相同 ─────────
-- 規則：每隊依棒次輪流打，每位打者的打席數與結果種類跟他的合計一致（打席數＝打數＋四壞＋死球＋犧飛＋犧短；
--   一安／二安／三安／全打、四壞／故四／死球、三振、犧飛、犧短、雙殺、其餘出局＝飛球或滾地球）；打點依打者合計分配（全壘打至少 1 分）。
--   出局數累計、每 3 個出局換半局、局數由出局數推算（所以局數可能不到 9 或超過 9，與逐局比分無關）；壘包狀態用簡單規則推進。
create or replace function public.sim_fill_atbats(p_bat jsonb, p_pit jsonb)
returns jsonb language plpgsql as $fn$
declare
  v_out jsonb := p_bat;
  atb jsonb[];
  t int; idxs int[]; n int; i int; k int; m int;
  b jsonb; pa text[]; rb int[]; elig int[]; nh int; nhr int; rem int;
  lists jsonb[]; ptr int[]; total int; left_n int;
  opp text; r text; code text; rbi int;
  outs int := 0; inn int; ob int; oa int; r1 text; r2 text; r3 text; b1 text; b2 text; b3 text;
  flys text[] := array['中飛','左飛','右飛','游飛','三飛','二飛'];
  grds text[] := array['游滾','二滾','一滾','三滾'];
  desc_t text; tail text; rb_txt text; is_out boolean;
begin
  atb := array_fill('[]'::jsonb, array[jsonb_array_length(p_bat)]);
  for t in 1..2 loop
    idxs := array(select (e.ord - 1)::int from jsonb_array_elements(p_bat) with ordinality e(v, ord)
                   where (e.v ->> 'visitingHomeType')::int = t order by (e.v ->> 'battingOrder')::int);
    n := coalesce(array_length(idxs, 1), 0);
    continue when n = 0;
    select e ->> 'name' into opp from jsonb_array_elements(p_pit) e
     where (e ->> 'visitingHomeType')::int <> t order by (e ->> 'order')::int limit 1;

    lists := array_fill('{}'::jsonb, array[n]); ptr := array_fill(0, array[n]); total := 0;
    for i in 1..n loop
      b := p_bat -> idxs[i];
      pa := '{}';
      for k in 1..greatest(coalesce((b ->> 'singles')::int, 0), 0) loop pa := pa || (case when random() < 0.12 then '內安' else '一安' end)::text; end loop;
      for k in 1..greatest(coalesce((b ->> 'doubles')::int, 0), 0) loop pa := pa || '二安'::text; end loop;
      for k in 1..greatest(coalesce((b ->> 'triples')::int, 0), 0) loop pa := pa || '三安'::text; end loop;
      for k in 1..greatest(coalesce((b ->> 'home_runs')::int, 0), 0) loop pa := pa || '全打'::text; end loop;
      for k in 1..greatest(coalesce((b ->> 'walks')::int, 0) - least(coalesce((b ->> 'ibb')::int, 0), coalesce((b ->> 'walks')::int, 0)), 0) loop pa := pa || '四壞'::text; end loop;
      for k in 1..least(coalesce((b ->> 'ibb')::int, 0), coalesce((b ->> 'walks')::int, 0)) loop pa := pa || '故四'::text; end loop;
      for k in 1..greatest(coalesce((b ->> 'hbp')::int, 0), 0) loop pa := pa || '死球'::text; end loop;
      for k in 1..greatest(coalesce((b ->> 'strikeouts')::int, 0), 0) loop pa := pa || '三振'::text; end loop;
      for k in 1..greatest(coalesce((b ->> 'sacrifice_flies')::int, 0), 0) loop pa := pa || '犧飛'::text; end loop;
      for k in 1..greatest(coalesce((b ->> 'sacrifice_bunts')::int, 0), 0) loop pa := pa || '犧短'::text; end loop;
      -- 其餘出局（打數 − 安打 − 三振）：先放雙殺，剩下隨機飛球／滾地球
      m := greatest(coalesce((b ->> 'at_bats')::int, 0) - coalesce((b ->> 'hits')::int, 0) - coalesce((b ->> 'strikeouts')::int, 0), 0);
      for k in 1..least(coalesce((b ->> 'double_plays')::int, 0), m) loop pa := pa || '雙殺'::text; end loop;
      for k in 1..(m - least(coalesce((b ->> 'double_plays')::int, 0), m)) loop
        pa := pa || (case when random() < 0.5 then flys[1 + floor(random() * 6)::int] else grds[1 + floor(random() * 4)::int] end)::text;
      end loop;
      pa := coalesce((select array_agg(x order by random()) from unnest(pa) x), '{}');
      -- 打點分配：全壘打至少 1 分，其餘隨機分給安打／犧飛的打席（沒有就任選）
      rb := array_fill(0, array[greatest(coalesce(array_length(pa, 1), 0), 1)]);
      if coalesce(array_length(pa, 1), 0) > 0 then
        nhr := 0;
        for k in 1..array_length(pa, 1) loop if pa[k] = '全打' then rb[k] := 1; nhr := nhr + 1; end if; end loop;
        rem := greatest(coalesce((b ->> 'rbis')::int, 0) - nhr, 0);
        elig := array(select q from generate_subscripts(pa, 1) q where pa[q] in ('一安','內安','二安','三安','全打','犧飛'));
        for k in 1..rem loop
          m := case when coalesce(array_length(elig, 1), 0) > 0 then elig[1 + floor(random() * array_length(elig, 1))::int]
                    else 1 + floor(random() * array_length(pa, 1))::int end;
          rb[m] := rb[m] + 1;
        end loop;
      end if;
      lists[i] := jsonb_build_object('pa', to_jsonb(pa), 'rb', to_jsonb(rb));
      total := total + coalesce(array_length(pa, 1), 0);
    end loop;

    -- 依棒次輪流打
    outs := 0; r1 := null; r2 := null; r3 := null; left_n := total; k := 0;
    while left_n > 0 loop
      i := (k % n) + 1; k := k + 1;
      continue when ptr[i] >= jsonb_array_length(lists[i] -> 'pa');
      b := p_bat -> idxs[i];
      r := (lists[i] -> 'pa') ->> ptr[i];
      rbi := ((lists[i] -> 'rb') ->> ptr[i])::int;
      ptr[i] := ptr[i] + 1; left_n := left_n - 1;
      code := b ->> 'playerCode';
      inn := outs / 3 + 1; ob := outs % 3;
      b1 := r1; b2 := r2; b3 := r3;
      if r = '雙殺' and not (r1 is not null and ob <= 1) then r := '游滾'; end if;
      is_out := r in ('中飛','左飛','右飛','游飛','三飛','二飛','游滾','二滾','一滾','三滾','三振','犧飛','犧短','雙殺');
      rb_txt := case when rbi > 0 then rbi || '分打點。' else '' end;
      if is_out then
        outs := outs + case when r = '雙殺' then 2 else 1 end;
        if r = '犧飛' and r3 is not null then r3 := null; end if;
        if r = '犧短' then r3 := r2; r2 := r1; r1 := null; end if;
        if r = '雙殺' then r1 := null; end if;
        if outs % 3 = 0 then r1 := null; r2 := null; r3 := null; end if;
      elsif r in ('四壞','故四','死球') then
        if r1 is not null and r2 is not null then r3 := r2; end if;
        if r1 is not null then r2 := r1; end if;
        r1 := code;
      elsif r in ('一安','內安') then r3 := r2; r2 := r1; r1 := code;
      elsif r = '二安' then r3 := r1; r2 := code; r1 := null;
      elsif r = '三安' then r3 := code; r2 := null; r1 := null;
      elsif r = '全打' then r1 := null; r2 := null; r3 := null;
      end if;
      oa := outs - (inn - 1) * 3;
      desc_t := case r
        when '中飛' then '擊出中外野高飛球， 打者-中外野手 飛球接殺出局。'
        when '左飛' then '擊出左外野高飛球， 打者-左外野手 飛球接殺出局。'
        when '右飛' then '擊出右外野高飛球， 打者-右外野手 飛球接殺出局。'
        when '游飛' then '擊出內野高飛球， 打者-游擊手 飛球接殺出局。'
        when '三飛' then '擊出內野高飛球， 打者-三壘手 飛球接殺出局。'
        when '二飛' then '擊出內野高飛球， 打者-二壘手 飛球接殺出局。'
        when '游滾' then '擊出內野滾地球， 打者-游擊手  傳一壘手刺殺出局。'
        when '二滾' then '擊出內野滾地球， 打者-二壘手  傳一壘手刺殺出局。'
        when '三滾' then '擊出內野滾地球， 打者-三壘手  傳一壘手刺殺出局。'
        when '一滾' then '擊出內野滾地球， 打者-一壘手 自踩壘包出局。'
        when '三振' then '揮棒落空。 打者出局-三振出局。'
        when '犧飛' then '擊出右外野高飛球， 打者出局-犧牲飛球出局。' || rb_txt
        when '犧短' then '擊出球(觸擊)， 打者-犧牲短打 捕手  傳一壘手刺殺出局。'
        when '雙殺' then '擊出內野滾地球， 打者出局-雙殺打。'
        when '一安' then '擊出中外野高飛球，一壘安打 。' || rb_txt
        when '內安' then '擊出內野滾地球，擊出一壘方向內野安打。' || rb_txt
        when '二安' then '擊出左外野平飛球，二壘安打 。' || rb_txt
        when '三安' then '擊出右外野高飛球，三壘安打 。' || rb_txt
        when '全打' then '擊出右外野高飛球，全壘打。' || greatest(rbi, 1) || '分打點。'
        when '四壞' then '壞球。四壞球上壘。'
        when '故四' then '故意四壞球上壘。'
        else '壞球。觸身死球上壘。' end;
      tail := case when is_out then ' ' || oa || '人出局。' else '' end;
      atb[idxs[i] + 1] := atb[idxs[i] + 1] || jsonb_build_array(jsonb_build_object(
        'inning', inn, 'half', case t when 1 then 'top' else 'bottom' end, 'result', r,
        'outsBefore', ob, 'outsAfter', case when is_out then oa else ob end,
        'bases', jsonb_build_object('first', b1 is not null, 'second', b2 is not null, 'third', b3 is not null),
        'runners', jsonb_build_object('first', b1, 'second', b2, 'third', b3),
        'rbi', case when r = '全打' then greatest(rbi, 1) else rbi end, 'runsScored', case when r = '全打' then greatest(rbi, 1) else rbi end,
        'pitcher', opp, 'pitchCount', 3 + floor(random() * 5)::int, 'text', desc_t || tail));
    end loop;
  end loop;
  for i in 1..jsonb_array_length(p_bat) loop
    v_out := jsonb_set(v_out, array[(i - 1)::text, 'atBats'], atb[i]);
  end loop;
  return v_out;
end
$fn$;

-- 把已經補過、但還沒有逐打席的模擬場次補上逐打席（只動 data->>'sim' = 'true' 的列）
create or replace function public.sim_boxscores_atbats(p_date date default null)
returns text language plpgsql as $fn$
declare n int;
begin
  update public.cpbl_game_boxscores x
     set data = jsonb_set(x.data, '{batters}', public.sim_fill_atbats(x.data -> 'batters', x.data -> 'pitchers'))
   where x.season = 2026 and x.kind_code = 'A' and x.game_no >= 9001 and x.data ->> 'sim' = 'true'
     and (p_date is null or x.game_date = p_date)
     and not exists (select 1 from jsonb_array_elements(x.data -> 'batters') b where jsonb_array_length(b -> 'atBats') > 0);
  get diagnostics n = row_count;
  return format('模擬逐打席：補了 %s 場', n);
end
$fn$;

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

    v_bat := public.sim_fill_atbats(v_bat, v_pit);  -- 逐打席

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

-- ───────── 模擬時鐘（快轉）：一次做完「登錄成績 → 逐局數據 → 逐打席 → 重算對戰比分」，補到指定日期（含）。
-- 模擬賽季的日期是固定的（見 sim_season_generate.sql），所以「快轉」＝把這支補到更晚的日期：
--   select public.sim_fast_forward();                 -- 補到台灣時間今天（和下面最後四行等價）
--   select public.sim_fast_forward('2026-12-20');      -- 一路快轉到 12/20（含）；日期晚於模擬賽季最後一天就等於補完整季
-- 只寫模擬場次（game_no >= 9001），可重複執行，已補過的不會動。要退回請用 sim_season_cleanup.sql。
create or replace function public.sim_fast_forward(p_until date default null)
returns text language plpgsql as $fn$
declare
  v_until date := coalesce(p_until, (now() at time zone 'Asia/Taipei')::date);
  v_stats text;
  v_box   text;
  v_atb   text;
begin
  v_stats := public.sim_game_stats(v_until);
  v_box   := public.sim_boxscores_fill(v_until);
  v_atb   := public.sim_boxscores_atbats(v_until);
  perform public.update_matchup_scores();
  return format('快轉到 %s：成績【%s】逐局【%s】逐打席【%s】；對戰比分已重算', v_until, v_stats, v_box, v_atb);
end
$fn$;

-- 執行（先登錄成績，再補官網逐局數據）
select public.sim_game_stats();
select public.sim_boxscores_fill();
select public.sim_boxscores_atbats();     -- 為先前已補、還沒有逐打席的模擬場次補上逐打席
select public.update_matchup_scores();  -- 重算對戰比分（否則存的比分最多落後一小時，與即時統計不一致）
