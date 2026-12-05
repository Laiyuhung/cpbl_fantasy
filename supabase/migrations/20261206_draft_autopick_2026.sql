-- 自動選秀的排名數據區間：2025 球季 → 2026 球季。
-- draft_choose_player（時限到了替玩家自動選人）裡「排名最高的可選球員」原本固定用 2025 球季，
-- 改成 2026 球季，並把區間抽成函式開頭的變數 v_window，之後要換區間只改那一行。
-- 排名算法不變（各項 Z 分數 × 權重加總，與 /api/league/[id]/rankings 相同）。
-- 只替換這一個函式，draft_tick_league / draft_tick_all 不需要動。可重複執行。

create or replace function public.draft_choose_player(
  p_league_id uuid,
  p_manager_id uuid,
  out o_player_id uuid,
  out o_queue_id uuid
)
language plpgsql
as $$
declare
  v_limit     integer;
  v_scoring   text;
  v_bcats     jsonb;
  v_pcats     jsonb;
  v_h2h       boolean;
  v_window    text    := '2026 Season';   -- 自動選秀的排名所用的數據區間；要改只改這一行
  v_exclude_f boolean := false;
  v_my_f      integer;
  v_bmap      jsonb := '{"Games Played (GP)": "z_gp", "Plate Appearances (PA)": "z_pa", "At Bats (AB)": "z_ab", "Hits (H)": "z_h", "Singles (1B)": "z_1b", "Doubles (2B)": "z_2b", "Triples (3B)": "z_3b", "Home Runs (HR)": "z_hr", "Extra Base Hits (XBH)": "z_xbh", "Total Bases (TB)": "z_tb", "Runs (R)": "z_r", "Runs Batted In (RBI)": "z_rbi", "Strikeouts (K)": "z_k", "Walks (BB)": "z_bb", "Hit By Pitch (HBP)": "z_hbp", "Sacrifice Hits (SH)": "z_sh", "Sacrifice Flies (SF)": "z_sf", "Stolen Bases (SB)": "z_sb", "Caught Stealing (CS)": "z_cs", "Ground Into Double Play (GIDP)": "z_gidp", "Hitting for the Cycle (CYC)": "z_cyc", "Batting Average (AVG)": "z_avg", "On-base Percentage (OBP)": "z_obp", "Slugging Percentage (SLG)": "z_slg", "On-base + Slugging Percentage (OPS)": "z_ops"}'::jsonb;
  v_pmap      jsonb := '{"Appearances (APP)": "z_app", "Games Started (GS)": "z_gs", "Relief Appearances (RAPP)": "z_rapp", "Innings Pitched (IP)": "z_ip", "Outs (OUT)": "z_out", "Total Batters Faced (TBF)": "z_tbf", "Pitch Count (PC)": "z_pc", "Wins (W)": "z_w", "Losses (L)": "z_l", "Holds (HLD)": "z_hld", "Saves (SV)": "z_sv", "Saves + Holds (SV+HLD)": "z_svhld", "Relief Wins (RW)": "z_rw", "Relief Losses (RL)": "z_rl", "Hits (H)": "z_h", "Home Runs (HR)": "z_hr", "Strikeouts (K)": "z_k", "Walks (BB)": "z_bb", "Intentional Walks (IBB)": "z_ibb", "Hit Batters (HBP)": "z_hbp", "Runs Allowed (RA)": "z_ra", "Earned Runs (ER)": "z_er", "Quality Starts (QS)": "z_qs", "Complete Games (CG)": "z_cg", "Shutouts (SHO)": "z_sho", "Perfect Games (PG)": "z_pg", "No Hitters (NH)": "z_nh", "Earned Run Average (ERA)": "z_era", "(Walks + Hits)/ Innings Pitched (WHIP)": "z_whip", "Winning Percentage (WIN%)": "z_win%", "Strikeouts per Nine Innings (K/9)": "z_k/9", "Walks Per Nine Innings (BB/9)": "z_bb/9", "Strikeout to Walk Ratio (K/BB)": "z_k/bb", "Hits Per Nine Innings (H/9)": "z_h/9", "On-base Percentage Against (OBPA)": "z_obpa"}'::jsonb;
begin
  select s.foreigner_active_limit, s.scoring_type,
         coalesce(to_jsonb(s.batter_stat_categories), '[]'::jsonb),
         coalesce(to_jsonb(s.pitcher_stat_categories), '[]'::jsonb)
    into v_limit, v_scoring, v_bcats, v_pcats
  from public.league_settings s
  where s.league_id = p_league_id;

  v_h2h := v_scoring = 'Head-to-Head Fantasy Points';

  -- 外籍球員已達上限就排除外籍球員
  if v_limit is not null then
    select count(*) into v_my_f
    from public.draft_picks dp
    join public.player_list pl on pl.player_id = dp.player_id
    where dp.league_id = p_league_id and dp.manager_id = p_manager_id
      and lower(coalesce(pl.identity, '')) in ('foreigner', 'f');
    v_exclude_f := v_my_f >= v_limit;
  end if;

  -- 1) 先看這位玩家的選秀佇列
  select q.player_id, q.queue_id into o_player_id, o_queue_id
  from public.draft_queues q
  join public.player_list pl on pl.player_id = q.player_id
  where q.league_id = p_league_id and q.manager_id = p_manager_id
    and not exists (select 1 from public.draft_picks dp where dp.league_id = p_league_id and dp.player_id = q.player_id)
    and not (v_exclude_f and lower(coalesce(pl.identity, '')) in ('foreigner', 'f'))
  order by q.rank_order asc
  limit 1;
  if o_player_id is not null then
    return;
  end if;
  o_queue_id := null;

  -- 2) 排名最高的可選球員（算法與 /api/league/[id]/rankings 相同：各項 Z 分數 × 權重加總，區間見上面的 v_window）
  with bcols as (
    select v_bmap ->> cat as col,
           case when v_h2h then coalesce((select w.weight::numeric from public.league_stat_category_weights w
                                          where w.league_id = p_league_id and w.category_type = 'batter' and w.category_name = cat), 1.0)
                else 1.0 end as w
    from jsonb_array_elements_text(v_bcats) as t(cat)
    where v_bmap ? cat
  ),
  pcols as (
    select v_pmap ->> cat as col,
           case when v_h2h then coalesce((select w.weight::numeric from public.league_stat_category_weights w
                                          where w.league_id = p_league_id and w.category_type = 'pitcher' and w.category_name = cat), 1.0)
                else 1.0 end as w
    from jsonb_array_elements_text(v_pcats) as t(cat)
    where v_pmap ? cat
  ),
  bz as (
    select r.player_id,
           coalesce(sum((j.v ->> bc.col)::numeric * bc.w) filter (where (j.v ->> bc.col) is not null), 0) as z
    from public.v_batting_scoring r
    cross join lateral (select to_jsonb(r) as v) j
    cross join bcols bc
    where r.time_window = v_window
    group by r.player_id
  ),
  pz as (
    select r.player_id,
           coalesce(sum((j.v ->> pc.col)::numeric * pc.w) filter (where (j.v ->> pc.col) is not null), 0) as z
    from public.v_pitching_scoring r
    cross join lateral (select to_jsonb(r) as v) j
    cross join pcols pc
    where r.time_window = v_window
    group by r.player_id
  ),
  totals as (
    select player_id, sum(z) as total
    from (select player_id, z from bz union all select player_id, z from pz) u
    group by player_id
  )
  select t.player_id into o_player_id
  from totals t
  join public.player_list pl on pl.player_id = t.player_id
  where pl.available = true
    and not exists (select 1 from public.draft_picks dp where dp.league_id = p_league_id and dp.player_id = t.player_id)
    and not (v_exclude_f and lower(coalesce(pl.identity, '')) in ('foreigner', 'f'))
  order by round(t.total, 2) desc, t.player_id asc
  limit 1;
  if o_player_id is not null then
    return;
  end if;

  -- 3) 實在沒有排名資料就隨機選一位可選的
  select pl.player_id into o_player_id
  from public.player_list pl
  where pl.available = true
    and not exists (select 1 from public.draft_picks dp where dp.league_id = p_league_id and dp.player_id = pl.player_id)
    and not (v_exclude_f and lower(coalesce(pl.identity, '')) in ('foreigner', 'f'))
  order by random()
  limit 1;
end;
$$;
revoke all on function public.draft_choose_player(uuid, uuid) from public, anon, authenticated;
grant execute on function public.draft_choose_player(uuid, uuid) to service_role;
