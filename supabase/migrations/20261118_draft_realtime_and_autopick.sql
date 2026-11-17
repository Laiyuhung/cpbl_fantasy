-- 選秀：即時推送 + 伺服器端權威計時（自動選秀）。
--
-- 舊做法：
--   * 每個連線的玩家每 5 秒輪詢 /draft/state；
--   * 自動選秀寫在那支 GET 裡 —— 時限到了要「剛好有人來輪詢」才會選，沒人在線選秀就停住。
-- 新做法：
--   1. 推送：draft_picks 有變動（選人、換下一位的時限）或聯盟狀態改變時，資料庫自己用 Supabase Realtime
--      對頻道 `draft:<league_id>` 廣播一個「有變動」的訊號（不帶機密資料），所有連線的人 1 秒內收到並重新抓狀態。
--      手動選秀、自動選秀、開始選秀都走同一個觸發器，不會漏。
--   2. 計時：pg_cron 每 10 秒執行 draft_tick_all()，時限到了就由資料庫自動選秀（先看佇列，沒有就選
--      2025 球季排名最高的可選球員，並遵守外籍球員上限）。邏輯與原本 JavaScript 版相同。
--   3. 保留「選秀失敗自動重置」的保護：必須「有人進過選秀室（或手動選過）」才會自動選秀。
--      完全沒人來的聯盟，30 分鐘後仍由 fn_reset_failed_drafts() 重置，不會被伺服器默默選完。
--
-- 只新增資料表／函式／觸發器／排程，不改動既有資料。可重複執行。

-- ── 1. 記錄「有人進過選秀室」 ─────────────────────────────────────
create table if not exists public.draft_room_state (
  league_id  uuid primary key,
  engaged_at timestamptz not null default now()
);
comment on table public.draft_room_state is '選秀室是否有人進來過（有才會由伺服器自動選秀）；engaged_at 要不早於本次選秀開始時間才算';
alter table public.draft_room_state enable row level security;
revoke all on public.draft_room_state from anon, authenticated;

-- ── 2. 每一順位的時限秒數（和 JavaScript 版相同：設定的時間 + 10 秒緩衝）─────
create or replace function public.draft_pick_duration_seconds(p_pick_time text)
returns integer
language sql
immutable
as $$
  select coalesce(
    case
      when lower(p_pick_time) like '%minute%' then substring(p_pick_time from '\d+')::int * 60
      when lower(p_pick_time) like '%second%' then substring(p_pick_time from '\d+')::int
    end,
    60
  ) + 10;
$$;

-- ── 3. 自動選秀要選誰：佇列優先，其次排名最高的可選球員 ───────────────────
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

  -- 2) 排名最高的可選球員（算法與 /api/league/[id]/rankings 相同：各項 Z 分數 × 權重加總，2025 球季）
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
    where r.time_window = '2025 Season'
    group by r.player_id
  ),
  pz as (
    select r.player_id,
           coalesce(sum((j.v ->> pc.col)::numeric * pc.w) filter (where (j.v ->> pc.col) is not null), 0) as z
    from public.v_pitching_scoring r
    cross join lateral (select to_jsonb(r) as v) j
    cross join pcols pc
    where r.time_window = '2025 Season'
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

-- ── 4. 單一聯盟的「推進一步」：開始選秀、設時限、時限到了自動選秀 ─────────────
-- p_engage = true：代表有人正在看選秀室（網站的 /draft/state 會帶 true），並記下「有人進來過」。
-- 回傳說明這次做了什麼：not_started / not_engaged / deadline_set / waiting / auto_picked / ...
create or replace function public.draft_tick_league(p_league_id uuid, p_engage boolean default false)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status   text;
  v_start    timestamptz;
  v_picktime text;
  v_total    integer;
  v_remain   integer;
  v_cur      public.draft_picks%rowtype;
  v_dur      integer;
  v_last     timestamptz;
  v_pid      uuid;
  v_qid      uuid;
  v_rows     integer;
begin
  -- 同一個聯盟同時只有一個在推進（多人同時輪詢也不會重複選）
  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));

  select ls.status, s.live_draft_time, s.live_draft_pick_time
    into v_status, v_start, v_picktime
  from public.league_statuses ls
  join public.league_settings s on s.league_id = ls.league_id
  where ls.league_id = p_league_id;
  if not found then return 'no_league'; end if;

  select count(*), count(*) filter (where player_id is null) into v_total, v_remain
  from public.draft_picks where league_id = p_league_id;
  if v_total = 0 then return 'no_picks'; end if;
  if v_remain = 0 then return 'complete'; end if;
  if v_start is null or now() < v_start then return 'not_started'; end if;
  if v_status not in ('pre-draft', 'drafting now') then return 'not_in_draft'; end if;

  -- 有人進選秀室才算「選秀有人在進行」（沒人來的聯盟交給 fn_reset_failed_drafts 重置）
  if p_engage then
    insert into public.draft_room_state (league_id, engaged_at) values (p_league_id, now())
    on conflict (league_id) do update set engaged_at = now()
      where public.draft_room_state.engaged_at < v_start;
  end if;
  if not exists (select 1 from public.draft_room_state d where d.league_id = p_league_id and d.engaged_at >= v_start) then
    return 'not_engaged';
  end if;

  if v_status = 'pre-draft' then
    update public.league_statuses set status = 'drafting now' where league_id = p_league_id;
  end if;

  select * into v_cur from public.draft_picks
  where league_id = p_league_id and player_id is null
  order by pick_number asc
  limit 1
  for update;
  if not found then return 'complete'; end if;

  v_dur := public.draft_pick_duration_seconds(v_picktime);

  -- 第一次：以上一順位選出的時間（沒有就是現在）起算
  if v_cur.deadline is null then
    select picked_at into v_last from public.draft_picks
    where league_id = p_league_id and player_id is not null
    order by pick_number desc limit 1;
    update public.draft_picks
       set deadline = coalesce(v_last, now()) + make_interval(secs => v_dur)
     where pick_id = v_cur.pick_id;
    return 'deadline_set';
  end if;

  if v_cur.deadline >= now() then return 'waiting'; end if;

  -- 時限到 → 自動選秀
  select o_player_id, o_queue_id into v_pid, v_qid
  from public.draft_choose_player(p_league_id, v_cur.manager_id);
  if v_pid is null then return 'no_player'; end if;

  update public.draft_picks
     set player_id = v_pid, is_auto_picked = true, picked_at = now()
   where pick_id = v_cur.pick_id and player_id is null;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then return 'already_picked'; end if;

  if v_qid is not null then
    delete from public.draft_queues where queue_id = v_qid;
  end if;

  -- 下一順位的時限
  update public.draft_picks
     set deadline = now() + make_interval(secs => v_dur)
   where pick_id = (
     select pick_id from public.draft_picks
     where league_id = p_league_id and player_id is null
     order by pick_number asc limit 1
   );
  return 'auto_picked';
end;
$$;

-- ── 5. 排程用：掃過所有進行中的選秀，各推進一步 ────────────────────────────
create or replace function public.draft_tick_all()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_count integer := 0;
  v_res text;
begin
  for r in
    select ls.league_id
    from public.league_statuses ls
    join public.league_settings s on s.league_id = ls.league_id
    where ls.status in ('pre-draft', 'drafting now')
      and s.live_draft_time <= now()
      and exists (select 1 from public.draft_room_state d where d.league_id = ls.league_id and d.engaged_at >= s.live_draft_time)
      and exists (select 1 from public.draft_picks dp where dp.league_id = ls.league_id and dp.player_id is null)
  loop
    begin
      v_res := public.draft_tick_league(r.league_id, false);
      if v_res in ('auto_picked', 'deadline_set') then v_count := v_count + 1; end if;
    exception when others then
      raise warning 'draft_tick failed for league %: %', r.league_id, sqlerrm;
    end;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.draft_tick_league(uuid, boolean), public.draft_tick_all(),
  public.draft_choose_player(uuid, uuid), public.draft_pick_duration_seconds(text)
  from public, anon, authenticated;
grant execute on function public.draft_tick_league(uuid, boolean), public.draft_tick_all(),
  public.draft_choose_player(uuid, uuid), public.draft_pick_duration_seconds(text)
  to service_role;

-- ── 6. 推送：把這兩張表加進 Supabase Realtime 的發布清單 ─────────────────────
-- 之後客戶端用 WebSocket 訂閱 draft_picks（選人、換時限）與 league_statuses（開始選秀）的變動，
-- 手動選秀、自動選秀、開始選秀都會即時推送。（改用 Postgres Changes：這個專案的
-- realtime.messages 沒有分區，資料庫端直接廣播 realtime.send 會失敗，所以不走那條路。）
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'draft_picks') then
    alter publication supabase_realtime add table public.draft_picks;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'league_statuses') then
    alter publication supabase_realtime add table public.league_statuses;
  end if;
end $$;

-- ── 7. 排程：每 10 秒推進一次；排程執行紀錄每天清一次，避免越積越多 ─────────────
select cron.schedule('draft-tick', '10 seconds', 'select public.draft_tick_all()');
select cron.schedule(
  'purge-cron-run-history',
  '20 19 * * *',  -- UTC 19:20 = 台灣時間 03:20
  $$DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days'$$
);
