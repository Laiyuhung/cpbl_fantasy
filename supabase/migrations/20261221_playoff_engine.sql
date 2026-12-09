-- 季後賽引擎：自動排季後賽 ＋ 排名賽（沒進季後賽的人也要打），並提供「就算還沒開打也能看」的對戰圖資料。
--
-- 設計重點
--   · 賽程 = 例行賽結束後，每週一輪（週數取自 league_schedule 裡 week_type='playoffs' 的列）。
--   · 進季後賽的 P 隊（設定 '4 teams - 2 weeks' 的 4）打「季後賽」，其餘 N-P 隊打「排名賽」，同一週一起打。
--     只要輸一場就掉進排名賽：季後賽（trk='P'）只有冠軍路線，輸家組（季軍賽、第5名賽…）都算排名賽（bracket_type='consolation'）。
--   · 兩條賽道用同一套規則：隊伍分成「組」，每輪每組內配對，贏的升上組、輸的降到下組，直到每組只剩 1 隊＝名次確定。
--       配對：組內人數 s，補到 2 的次方 pp（補的是空位，遇到空位的人輪空）。
--       固定種子（Playoff Reseeding = No）：第 1 輪依標準對戰表（1v8、4v5、2v7、3v6 …），之後勝者依對戰圖往下打（1v8 的勝者碰 4v5 的勝者）。
--       重新排種（Playoff Reseeding = Yes）：每一輪都重排，組內種子最高 vs 最低、次高 vs 次低（輪空的永遠是最高種子）。
--       降組後的排名賽同樣處理（固定種子＝依來源順序，重新排種＝按例行賽種子重排）。
--   · 週數不夠打完（例如 2 隊季後賽只有 1 週、其餘 8 隊要打排名賽）：打到最後一週為止，沒打完的組依例行賽種子決定名次。
--   · 名次確定的隊伍寫入 league_playoff_eliminated（＝「不會再有比賽」，Lock Eliminated Teams 照舊用這張表）；全部確定後寫入 league_final_standings。
--   · 平手：依聯盟設定 playoff_tie_breaker（Higher seed wins / Head-to-head，Head-to-head 比例行賽對戰勝場，仍平手就種子高的贏）。
--     平手的勝者寫在 league_matchups.tiebreak_winner_id（update_matchup_scores 每小時會把平手的 winner_manager_id 清成 NULL，所以另開欄位）。
--   · 名次是否確定一律「重新從資料推算」（冪等）：排程不用記狀態，隨時重跑都安全。
--   · 舊的手動工具 setup_league_playoffs / process_playoff_round_advancement 引用已不存在的欄位，本檔不動它們（之後可 drop）。
--   · 手動排過季後賽（league_playoff_bracket.engine 為 NULL 的列）的聯盟，排程不會動它（視為舊版，沿用原本的後台工具）。
-- 可重複執行。還原：rollback_playoff_engine.sql

alter table public.league_matchups
  add column if not exists tiebreak_winner_id uuid references public.managers(manager_id) on delete set null;
alter table public.league_playoff_bracket
  add column if not exists engine smallint;

-- ───────── 標準對戰順序：p=8 → {1,8,4,5,2,7,3,6}（相鄰兩個配成一場；贏家依序相鄰再配對）─────────
create or replace function public.playoff_std_order(p int)
 returns int[]
 language plpgsql
 immutable
as $function$
declare o int[] := array[1,2]; k int := 2; n int[]; x int;
begin
  if p < 2 then return array[1]; end if;
  while k < p loop
    n := '{}';
    foreach x in array o loop n := n || x || (2*k + 1 - x); end loop;
    o := n; k := k * 2;
  end loop;
  return o;
end;
$function$;

-- ───────── 引擎：給「種子對應的經理」與目前的對戰結果，推算整張對戰圖（含尚未打的場次）─────────
-- p_seeds[i] = 第 i 種子的經理（可全為 NULL：純推算賽制，不查對戰結果）
-- 回傳 jsonb：
--   nodes  ：每一場 {key, round, week, ws/we(該週起訖日), phase(upcoming未開始/live進行中/ended已結束), trk('P'季後賽/'C'排名賽), lo, hi(這場決定的名次範圍), size, label, kind('match'/'bye'),
--            a:{sd,ref,mgr}, b:{…}, created, matchup_id, score_a, score_b, winner_sd, tiebreak}
--            sd＝種子號（已確定）；ref＝還不確定時的來源：'W:<key>'某場的勝者、'L:<key>'某場的敗者、'R:<i>'重新排種後該組第 i 高種子（附 cands＝該組所有可能的來源）
--   finals ：名次已確定的人 {sd, ref, rank, round, trk, truncated}
--   complete：N 個人的名次全部確定
create or replace function public.playoff_engine(
  p_league uuid, p_seeds uuid[], p_n int, p_p int, p_weeks int[], p_reseed boolean, p_lookup boolean default true
) returns jsonb
 language plpgsql
 stable
as $function$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_w int := coalesce(array_length(p_weeks, 1), 0);
  v_pe int := least(p_p, p_n);
  v_tb text := 'Higher seed wins';
  v_groups jsonb := '[]'::jsonb;
  v_next jsonb;
  v_nodes jsonb := '[]'::jsonb;
  v_finals jsonb := '[]'::jsonb;
  gi int; r int; j int; k int;
  g jsonb; slots jsonb; ranked jsonb; up jsonb; low jsonb;
  s int; pp int; lo int; trk text; known boolean;
  ord int[]; x int; y int;
  a jsonb; b jsonb; key text; stage text; lbl text;
  ma uuid; mb uuid; m record;
  w uuid; ws int; tb boolean; wa int; wb int; sa numeric; sb numeric;
  node jsonb; wslot jsonb; lslot jsonb; created boolean; mid uuid;
  v_ws date; v_we date; v_phase text;
begin
  if p_n < 2 or v_pe < 2 then
    return jsonb_build_object('n', p_n, 'p', v_pe, 'weeks', to_jsonb(p_weeks), 'reseed', p_reseed,
                              'nodes', '[]'::jsonb, 'finals', '[]'::jsonb, 'complete', false);
  end if;
  if p_league is not null then
    select coalesce(playoff_tie_breaker, 'Higher seed wins') into v_tb from public.league_settings where league_id = p_league;
  end if;

  -- 起始分組：P 隊（名次 1 起）、其餘為排名賽（名次 P+1 起）
  v_groups := jsonb_build_array(jsonb_build_object('lo', 1, 'trk', 'P',
    'sl', (select jsonb_agg(jsonb_build_object('sd', q) order by q) from generate_series(1, v_pe) q)));
  if p_n > v_pe then
    v_groups := v_groups || jsonb_build_array(jsonb_build_object('lo', v_pe + 1, 'trk', 'C',
      'sl', (select jsonb_agg(jsonb_build_object('sd', q) order by q) from generate_series(v_pe + 1, p_n) q)));
  end if;
  -- 只有 1 隊的組不用打（例如排名賽只剩 1 隊）：名次直接確定
  v_next := '[]'::jsonb;
  for gi in 0 .. jsonb_array_length(v_groups) - 1 loop
    g := v_groups -> gi;
    if jsonb_array_length(g -> 'sl') = 1 then
      v_finals := v_finals || jsonb_build_array(jsonb_build_object('sd', (g -> 'sl' -> 0) -> 'sd', 'ref', null,
        'rank', (g ->> 'lo')::int, 'round', 0, 'trk', g ->> 'trk'));
    else
      v_next := v_next || jsonb_build_array(g);
    end if;
  end loop;
  v_groups := v_next;

  for r in 1 .. v_w loop
    exit when jsonb_array_length(v_groups) = 0;
    v_next := '[]'::jsonb;
    -- 這一輪那一週的起訖日與狀態（未開始 upcoming／進行中 live／已結束 ended）
    v_ws := null; v_we := null; v_phase := null;
    if p_league is not null then
      select week_start, week_end into v_ws, v_we from public.league_schedule where league_id = p_league and week_number = p_weeks[r];
      v_phase := case when v_ws is null then null when v_today < v_ws then 'upcoming' when v_today <= v_we then 'live' else 'ended' end;
    end if;
    for gi in 0 .. jsonb_array_length(v_groups) - 1 loop
      g := v_groups -> gi;
      slots := g -> 'sl';
      s := jsonb_array_length(slots);
      lo := (g ->> 'lo')::int;
      trk := g ->> 'trk';
      pp := 1; while pp < s loop pp := pp * 2; end loop;
      known := not exists (select 1 from jsonb_array_elements(slots) e where e ->> 'sd' is null);
      up := '[]'::jsonb; low := '[]'::jsonb;

      stage := pp::text || '強賽';  -- 4強賽、8強賽（用數字）
      -- 只要輸一場就掉進排名賽：trk='P' 只有「冠軍路線」（一路贏的那組，名次從 1 起）；所有輸家組（含季軍賽）都是 'C'
      if trk = 'P' then
        lbl := case when s = 2 then '冠軍賽' else stage end;
      else
        lbl := case when s = 2 then (case when lo = 3 then '排名賽 · 季軍賽（第3、4名）' else format('排名賽 · 第%s、%s名', lo, lo + 1) end)
                    else format('排名賽 · 第%s–%s名 · %s', lo, lo + s - 1, stage) end;
      end if;

      -- 配對方式：固定種子且已過第 1 輪、人數剛好 2 的次方 → 依來源順序相鄰兩個打；其餘 → 依種子（最高 vs 最低）
      if r > 1 and not p_reseed and pp = s then
        ranked := slots; ord := null;
      else
        if known then
          ranked := (select jsonb_agg(e order by (e ->> 'sd')::int) from jsonb_array_elements(slots) e);
        else
          ranked := (select jsonb_agg(jsonb_build_object('sd', null, 'ref', 'R:' || q, 'cands', slots) order by q) from generate_series(1, s) q);
        end if;
        ord := public.playoff_std_order(pp);
      end if;

      for j in 1 .. pp / 2 loop
        if ord is null then
          a := ranked -> (2 * j - 2); b := ranked -> (2 * j - 1);
        else
          x := ord[2 * j - 1]; y := ord[2 * j];
          a := ranked -> (x - 1);
          b := case when y <= s then ranked -> (y - 1) else null end;
        end if;
        key := 'R' || r || 'G' || (gi + 1) || 'N' || j;
        ma := case when a ->> 'sd' is not null then p_seeds[(a ->> 'sd')::int] end;

        if b is null then
          node := jsonb_build_object('key', key, 'round', r, 'week', p_weeks[r], 'trk', trk, 'lo', lo, 'hi', lo + s - 1,
            'size', s, 'label', lbl, 'kind', 'bye', 'a', a || jsonb_build_object('mgr', ma), 'b', null,
            'ws', v_ws, 'we', v_we, 'phase', v_phase);
          up := up || jsonb_build_array(a);
        else
          mb := case when b ->> 'sd' is not null then p_seeds[(b ->> 'sd')::int] end;
          mid := null; w := null; ws := null; tb := false; sa := null; sb := null; created := false;
          if p_lookup and p_league is not null and ma is not null and mb is not null then
            select * into m from public.league_matchups mm
             where mm.league_id = p_league and mm.week_type = 'playoffs' and mm.week_number = p_weeks[r]
               and ((mm.manager_id_a = ma and mm.manager_id_b = mb) or (mm.manager_id_a = mb and mm.manager_id_b = ma))
             limit 1;
            if found then
              created := true; mid := m.id;
              if m.manager_id_a = ma then sa := m.score_a; sb := m.score_b; else sa := m.score_b; sb := m.score_a; end if;
              -- 這週已結束，且結束後有被 update_matchup_scores 重算過 → 比分才算定案
              if v_today > m.end_date and (m.updated_at at time zone 'Asia/Taipei')::date > m.end_date then
                w := coalesce(m.winner_manager_id, m.tiebreak_winner_id);
                if w is null then
                  if coalesce(m.score_a, 0) > coalesce(m.score_b, 0) then w := m.manager_id_a;
                  elsif coalesce(m.score_b, 0) > coalesce(m.score_a, 0) then w := m.manager_id_b;
                  else
                    tb := true; wa := 0; wb := 0;
                    if v_tb = 'Head-to-head' then
                      select count(*) filter (where winner_manager_id = ma), count(*) filter (where winner_manager_id = mb)
                        into wa, wb
                        from public.league_matchups
                       where league_id = p_league and week_type = 'regular_season'
                         and ((manager_id_a = ma and manager_id_b = mb) or (manager_id_a = mb and manager_id_b = ma));
                    end if;
                    if wa > wb then w := ma;
                    elsif wb > wa then w := mb;
                    elsif (a ->> 'sd')::int < (b ->> 'sd')::int then w := ma;
                    else w := mb; end if;
                  end if;
                end if;
                if w is not null then
                  ws := case when w = ma then (a ->> 'sd')::int else (b ->> 'sd')::int end;
                end if;
              end if;
            end if;
          end if;

          node := jsonb_build_object('key', key, 'round', r, 'week', p_weeks[r], 'trk', trk, 'lo', lo, 'hi', lo + s - 1,
            'size', s, 'label', lbl, 'kind', 'match',
            'a', a || jsonb_build_object('mgr', ma), 'b', b || jsonb_build_object('mgr', mb),
            'created', created, 'matchup_id', mid, 'score_a', sa, 'score_b', sb, 'winner_sd', ws, 'tiebreak', tb,
            'ws', v_ws, 'we', v_we, 'phase', v_phase);

          if ws is not null then
            wslot := jsonb_build_object('sd', ws);
            lslot := jsonb_build_object('sd', case when ws = (a ->> 'sd')::int then (b ->> 'sd')::int else (a ->> 'sd')::int end);
          else
            wslot := jsonb_build_object('sd', null, 'ref', 'W:' || key);
            lslot := jsonb_build_object('sd', null, 'ref', 'L:' || key);
          end if;
          up := up || jsonb_build_array(wslot);
          low := low || jsonb_build_array(lslot);
        end if;
        v_nodes := v_nodes || jsonb_build_array(node);
      end loop;

      -- 贏的（含輪空）升上組、輸的降到下組；只剩 1 隊＝名次確定
      if jsonb_array_length(up) = 1 then
        v_finals := v_finals || jsonb_build_array(jsonb_build_object('sd', (up -> 0) -> 'sd', 'ref', (up -> 0) -> 'ref',
          'rank', lo, 'round', r, 'trk', trk));
      elsif jsonb_array_length(up) > 1 then
        v_next := v_next || jsonb_build_array(jsonb_build_object('lo', lo, 'trk', trk, 'sl', up));
      end if;
      if jsonb_array_length(low) = 1 then
        v_finals := v_finals || jsonb_build_array(jsonb_build_object('sd', (low -> 0) -> 'sd', 'ref', (low -> 0) -> 'ref',
          'rank', lo + jsonb_array_length(up), 'round', r, 'trk', 'C'));
      elsif jsonb_array_length(low) > 1 then
        v_next := v_next || jsonb_build_array(jsonb_build_object('lo', lo + jsonb_array_length(up), 'trk', 'C', 'sl', low));
      end if;
    end loop;
    v_groups := v_next;
  end loop;

  -- 週數用完還沒打完的組：依例行賽種子排名次
  for gi in 0 .. jsonb_array_length(v_groups) - 1 loop
    g := v_groups -> gi;
    slots := g -> 'sl';
    if not exists (select 1 from jsonb_array_elements(slots) e where e ->> 'sd' is null) then
      k := 0;
      for x in select (e ->> 'sd')::int from jsonb_array_elements(slots) e order by (e ->> 'sd')::int loop
        v_finals := v_finals || jsonb_build_array(jsonb_build_object('sd', x, 'ref', null,
          'rank', (g ->> 'lo')::int + k, 'round', v_w, 'trk', g ->> 'trk', 'truncated', true));
        k := k + 1;
      end loop;
    end if;
  end loop;

  return jsonb_build_object('n', p_n, 'p', v_pe, 'weeks', to_jsonb(p_weeks), 'reseed', p_reseed,
    'nodes', v_nodes, 'finals', v_finals,
    'complete', (select count(*) from jsonb_array_elements(v_finals) f where f ->> 'sd' is not null) = p_n);
end;
$function$;

-- ───────── 對戰圖資料：前端呼叫（還沒有種子時，用目前即時排名「預測」種子）─────────
create or replace function public.playoff_plan(p_league uuid)
 returns jsonb
 language plpgsql
 stable
as $function$
declare
  st record; v_p int; weeks int[]; seeds uuid[]; v_projected boolean; v_n int; eng jsonb; seed_json jsonb; v_legacy boolean; v_status text;
begin
  select playoffs, playoff_reseeding into st from public.league_settings where league_id = p_league;
  if not found or st.playoffs is null or st.playoffs = 'No playoffs' then
    return jsonb_build_object('enabled', false);
  end if;
  v_p := coalesce((regexp_match(st.playoffs, '(\d+)\s+teams?', 'i'))[1]::int, 0);
  weeks := array(select week_number from public.league_schedule where league_id = p_league and week_type = 'playoffs' order by week_number);

  seeds := array(select manager_id from public.league_playoff_seeds where league_id = p_league order by seed);
  v_projected := coalesce(array_length(seeds, 1), 0) = 0;
  if v_projected then
    seeds := array(
      select lm.manager_id from public.league_members lm
      left join public.v_live_league_standings s on s.league_id = lm.league_id and s.manager_id = lm.manager_id
      where lm.league_id = p_league
      order by s.rank nulls last, s.win_pct desc nulls last, lm.joined_at, lm.manager_id);
  else
    seeds := seeds || array(
      select lm.manager_id from public.league_members lm
      left join public.v_league_standings s on s.league_id = lm.league_id and s.manager_id = lm.manager_id
      where lm.league_id = p_league and lm.manager_id <> all (seeds)
      order by s.rank nulls last, s.win_pct desc nulls last, lm.joined_at, lm.manager_id);
  end if;
  v_n := coalesce(array_length(seeds, 1), 0);

  eng := public.playoff_engine(p_league, seeds, v_n, v_p, weeks, coalesce(st.playoff_reseeding, 'No') = 'Yes', not v_projected);
  select coalesce(jsonb_agg(jsonb_build_object('seed', q.i, 'manager_id', q.mid, 'nickname', lm.nickname) order by q.i), '[]'::jsonb)
    into seed_json
    from unnest(seeds) with ordinality as q(mid, i)
    left join public.league_members lm on lm.league_id = p_league and lm.manager_id = q.mid;
  v_legacy := exists (select 1 from public.league_playoff_bracket where league_id = p_league and engine is null);
  select status into v_status from public.league_statuses where league_id = p_league;

  return eng || jsonb_build_object('enabled', true, 'projected', v_projected, 'legacy', v_legacy, 'status', v_status,
    'config', st.playoffs, 'seeds', seed_json);
end;
$function$;

-- ───────── 單一聯盟的排程動作：定種子 → 排下一輪 → 寫平手勝者 → 寫淘汰名單 → 寫最終排名 ─────────
create or replace function public.playoff_cycle_league(p_league uuid)
 returns jsonb
 language plpgsql
as $function$
declare
  st record; v_p int; v_n int; weeks int[]; v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_last_reg date; plan jsonb; nd jsonb; fn jsonb; wk record;
  ma uuid; mb uuid; mid uuid; v_ins int := 0; v_elim int := 0; v_seeded boolean := false; v_mgr uuid; v_win uuid;
begin
  select playoffs into st from public.league_settings where league_id = p_league;
  if not found or st.playoffs is null or st.playoffs = 'No playoffs' then return jsonb_build_object('skip', 'no playoffs'); end if;
  v_p := coalesce((regexp_match(st.playoffs, '(\d+)\s+teams?', 'i'))[1]::int, 0);
  weeks := array(select week_number from public.league_schedule where league_id = p_league and week_type = 'playoffs' order by week_number);
  if coalesce(array_length(weeks, 1), 0) = 0 then return jsonb_build_object('skip', 'no playoff weeks'); end if;
  select count(*) into v_n from public.league_members where league_id = p_league;
  if v_n < 2 then return jsonb_build_object('skip', 'too few members'); end if;

  -- 1. 例行賽全部定案後才定種子
  if not exists (select 1 from public.league_playoff_seeds where league_id = p_league) then
    select max(week_end) into v_last_reg from public.league_schedule where league_id = p_league and week_type = 'regular_season';
    if v_last_reg is null or v_today <= v_last_reg then return jsonb_build_object('skip', 'regular season not over'); end if;
    if exists (select 1 from public.league_matchups
                where league_id = p_league and week_type = 'regular_season' and manager_id_b is not null
                  and (v_today <= end_date or (winner_manager_id is null and not is_tie))) then
      return jsonb_build_object('skip', 'regular season not finalized');
    end if;
    begin
      refresh materialized view concurrently public.mv_league_standings;
    exception when others then
      raise warning '[playoff_cycle] mv_league_standings 刷新失敗：%', sqlerrm;
    end;
    insert into public.league_playoff_seeds (league_id, manager_id, seed)
    select p_league, t.manager_id, t.rn
      from (select lm.manager_id,
                   row_number() over (order by s.rank nulls last, s.win_pct desc nulls last, lm.joined_at, lm.manager_id) as rn
              from public.league_members lm
              left join public.v_league_standings s on s.league_id = lm.league_id and s.manager_id = lm.manager_id
             where lm.league_id = p_league) t
     where t.rn <= least(v_p, v_n);
    v_seeded := true;
  end if;

  plan := public.playoff_plan(p_league);
  if (plan ->> 'legacy')::boolean then return jsonb_build_object('skip', 'legacy bracket (manual)'); end if;

  -- 2. 排出「兩邊都確定、還沒建立」的場次
  for nd in select e from jsonb_array_elements(plan -> 'nodes') e where e ->> 'kind' = 'match' loop
    ma := (nd -> 'a' ->> 'mgr')::uuid; mb := (nd -> 'b' ->> 'mgr')::uuid;
    continue when ma is null or mb is null;
    select week_start, week_end into wk from public.league_schedule where league_id = p_league and week_number = (nd ->> 'week')::int;
    mid := (nd ->> 'matchup_id')::uuid;
    if mid is null then
      insert into public.league_matchups (league_id, week_number, week_type, start_date, end_date, manager_id_a, score_a, manager_id_b, score_b, is_tie, tie_categories_count)
      values (p_league, (nd ->> 'week')::int, 'playoffs', wk.week_start, wk.week_end, ma, 0, mb, 0, false, 0)
      returning id into mid;
      v_ins := v_ins + 1;
    end if;
    if not exists (select 1 from public.league_playoff_bracket where league_id = p_league and matchup_id = mid) then
      insert into public.league_playoff_bracket (league_id, matchup_id, round_number, bracket_type, bracket_label, manager_a_seed, manager_b_seed, engine)
      values (p_league, mid, (nd ->> 'round')::int, case when nd ->> 'trk' = 'P' then 'playoffs' else 'consolation' end,
              nd ->> 'label', (nd -> 'a' ->> 'sd')::int, (nd -> 'b' ->> 'sd')::int, 2);
    end if;
    -- 平手的勝者（update_matchup_scores 會把平手的 winner_manager_id 清掉，所以另存）
    if (nd ->> 'tiebreak')::boolean and nd ->> 'winner_sd' is not null then
      v_win := (plan -> 'seeds' -> ((nd ->> 'winner_sd')::int - 1) ->> 'manager_id')::uuid;
      update public.league_matchups set tiebreak_winner_id = v_win where id = mid and tiebreak_winner_id is distinct from v_win;
    end if;
  end loop;

  -- 3. 名次確定的人 → 淘汰名單（＝不會再有比賽）
  for fn in select e from jsonb_array_elements(plan -> 'finals') e where e ->> 'sd' is not null loop
    v_mgr := (plan -> 'seeds' -> ((fn ->> 'sd')::int - 1) ->> 'manager_id')::uuid;
    if not exists (select 1 from public.league_playoff_eliminated where league_id = p_league and manager_id = v_mgr) then
      insert into public.league_playoff_eliminated (league_id, manager_id, eliminated) values (p_league, v_mgr, true);
      v_elim := v_elim + 1;
    end if;
  end loop;

  -- 4. 全部確定 → 最終排名
  if (plan ->> 'complete')::boolean
     and (select count(*) from public.league_final_standings where league_id = p_league) <> v_n then
    delete from public.league_final_standings where league_id = p_league;
    insert into public.league_final_standings (league_id, manager_id, rank)
    select p_league, (plan -> 'seeds' -> ((f ->> 'sd')::int - 1) ->> 'manager_id')::uuid, (f ->> 'rank')::int
      from jsonb_array_elements(plan -> 'finals') f where f ->> 'sd' is not null;
  end if;

  return jsonb_build_object('seeded', v_seeded, 'inserted', v_ins, 'eliminated', v_elim, 'complete', plan -> 'complete');
end;
$function$;

-- ───────── 排程入口：掃所有賽季中／季後賽中的聯盟 ─────────
create or replace function public.run_playoff_cycle()
 returns jsonb
 language plpgsql
as $function$
declare
  lg record; res jsonb := '{}'::jsonb;
begin
  for lg in
    select ls.league_id
      from public.league_statuses ls
      join public.league_settings s on s.league_id = ls.league_id
     where ls.status in ('in season', 'playoffs')
       and s.playoffs is not null and s.playoffs <> 'No playoffs'
       and not exists (select 1 from public.archived_leagues al where al.league_id = ls.league_id)
  loop
    begin
      res := res || jsonb_build_object(lg.league_id::text, public.playoff_cycle_league(lg.league_id));
    exception when others then
      res := res || jsonb_build_object(lg.league_id::text, 'error: ' || sqlerrm);
      raise warning '[run_playoff_cycle] % 失敗：%', lg.league_id, sqlerrm;
    end;
  end loop;
  return res;
end;
$function$;

-- 每小時 :05、:35（台灣換日 00:02 的 run_matchup_refresh 之後，週結束的比分已定案）
do $$
begin
  if exists (select 1 from cron.job where jobname = 'playoff-cycle') then
    perform cron.unschedule('playoff-cycle');
  end if;
  perform cron.schedule('playoff-cycle', '5,35 * * * *', 'select public.run_playoff_cycle();');
end $$;
