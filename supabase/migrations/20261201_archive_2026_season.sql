-- 2026 賽季封存：把「戰績、每週球隊數據、每個對戰各類別的勝負與得分」硬寫入成固定資料，之後不再計算。
--   · archived_leagues：標記已封存的聯盟（season = 賽季）。這些聯盟之後不會再被排程重算、也不需要每日陣容。
--   · archived_weekly_manager_stats：每個球隊每週的 69 項數據（原本由 v_weekly_manager_stats 用每日陣容＋球員數據即時算出）。
--   · archived_matchup_categories：每個對戰、每個類別：兩隊的數值、誰贏、各得幾分（不含「該週由哪些球員組成」）。
--   · archived_league_standings：各聯盟最終戰績與排名（歷史戰績不需要 LIVE，所以 live 檢視也直接用這份）。
--   · 檢視 v_weekly_manager_stats／v_league_standings／v_live_league_standings 改成「已封存的讀固定資料、進行中的照舊即時計算」，
--     所有 API 與頁面的程式都不用改。原本的計算邏輯改名保留（v_weekly_manager_stats_calc、mv_league_standings、mv_live_league_standings）。
--   · 排程：update_matchup_scores 跳過已封存的聯盟；戰績的實體化檢視排程改成刷新改名後的 mv_*。
-- 不刪任何資料（刪每日陣容、持有紀錄等在 20261202）。可重複執行。
-- 之後要封存 2027：把該賽季已結束的聯盟加進 archived_leagues（season = 2027），再呼叫
--   select public.archive_season(2027);

-- ── 1. 已封存的聯盟 ──────────────────────────────────────────────
create table if not exists public.archived_leagues (
  league_id   uuid primary key,
  season      integer not null,
  archived_at timestamptz not null default now(),
  note        text
);
alter table public.archived_leagues enable row level security;
revoke all on public.archived_leagues from anon, authenticated;
grant all on public.archived_leagues to service_role;

-- 已結束的聯盟（含 2 個測試聯盟）都封存為 2026
insert into public.archived_leagues (league_id, season, note)
select s.league_id, 2026, case when t.league_id is not null then '測試聯盟' end
from public.league_statuses s
left join public.test_league t on t.league_id = s.league_id
where s.status = 'finished'
on conflict (league_id) do nothing;

-- ── 2. 固定資料表（結構與原本的檢視完全相同；只在第一次建立時複製） ──────────────
do $$
begin
  if to_regclass('public.archived_weekly_manager_stats') is null then
    execute 'create table public.archived_weekly_manager_stats as
             select v.* from public.v_weekly_manager_stats v where v.league_id in (select league_id from public.archived_leagues)';
    execute 'alter table public.archived_weekly_manager_stats add primary key (league_id, week_number, manager_id)';
    execute 'alter table public.archived_weekly_manager_stats enable row level security';
    execute 'revoke all on public.archived_weekly_manager_stats from anon, authenticated';
    execute 'grant all on public.archived_weekly_manager_stats to service_role';
  end if;
  if to_regclass('public.archived_league_standings') is null then
    execute 'create table public.archived_league_standings as
             select v.* from public.v_league_standings v where v.league_id in (select league_id from public.archived_leagues)';
    execute 'alter table public.archived_league_standings add primary key (league_id, manager_id)';
    execute 'alter table public.archived_league_standings enable row level security';
    execute 'revoke all on public.archived_league_standings from anon, authenticated';
    execute 'grant all on public.archived_league_standings to service_role';
  end if;
end $$;

-- ── 3. 每個對戰、每個類別的勝負與得分（計算規則與 update_matchup_scores 完全相同） ───
create table if not exists public.archived_matchup_categories (
  matchup_id    uuid not null,
  league_id     uuid not null,
  week_number   integer not null,
  category_type text not null check (category_type in ('batter', 'pitcher')),
  category_name text not null,            -- 例如 Hits (H)
  col_name      text not null,            -- 例如 b_h、p_era
  sort_order    integer not null,         -- 在聯盟設定裡的順序（先打擊、後投手）
  value_a       numeric,
  value_b       numeric,
  result        text not null check (result in ('a', 'b', 'tie')),
  points_a      numeric not null default 0,   -- 一般對戰：贏的一方 1 分；Fantasy Points：數值 × 權重
  points_b      numeric not null default 0,
  under_ip_a    boolean not null default false,  -- 該週投球局數未達下限（投手類別直接判對手贏）
  under_ip_b    boolean not null default false,
  primary key (matchup_id, category_type, category_name)
);
create index if not exists archived_matchup_categories_league_week_idx on public.archived_matchup_categories (league_id, week_number);
alter table public.archived_matchup_categories enable row level security;
revoke all on public.archived_matchup_categories from anon, authenticated;
grant all on public.archived_matchup_categories to service_role;

create or replace function public.archive_matchup_categories()
returns integer
language plpgsql
set search_path = public, pg_temp
as $$
declare
  m record;
  cat text; full_name text; abbrev text; col text; w numeric; weights jsonb;
  va numeric; vb numeric; sa numeric; sb numeric; ties integer;
  outs_a numeric; outs_b numeric; min_outs numeric; under_a boolean; under_b boolean;
  stats_a jsonb; stats_b jsonb; res text; pa numeric; pb numeric; ord integer;
  n integer := 0;
  lower_list text[] := ARRAY[
    'p_l', 'p_rl', 'p_bb', 'p_ibb', 'p_hbp', 'p_h', 'p_hr', 'p_ra', 'p_er', 'p_era', 'p_whip', 'p_bb/9', 'p_h/9', 'p_obpa',
    'b_k', 'b_cs', 'b_gidp', 'b_e'
  ];
  is_fp boolean;
begin
  delete from public.archived_matchup_categories where league_id in (select league_id from public.archived_leagues);

  for m in
    select mt.id, mt.league_id, mt.week_number, mt.manager_id_a, mt.manager_id_b,
           ls.scoring_type, ls.batter_stat_categories, ls.pitcher_stat_categories, ls.min_innings_pitched_per_week,
           (select to_jsonb(s) from public.archived_weekly_manager_stats s where s.league_id = mt.league_id and s.manager_id = mt.manager_id_a and s.week_number = mt.week_number) as sa_json,
           (select to_jsonb(s) from public.archived_weekly_manager_stats s where s.league_id = mt.league_id and s.manager_id = mt.manager_id_b and s.week_number = mt.week_number) as sb_json
    from public.league_matchups mt
    join public.league_settings ls on ls.league_id = mt.league_id
    where mt.league_id in (select league_id from public.archived_leagues)
      and mt.manager_id_b is not null
  loop
    stats_a := coalesce(m.sa_json, '{}'::jsonb);
    stats_b := coalesce(m.sb_json, '{}'::jsonb);
    is_fp := m.scoring_type = 'Head-to-Head Fantasy Points';
    select jsonb_object_agg(category_type || '_' || category_name, weight) into weights
      from public.league_stat_category_weights where league_id = m.league_id;
    min_outs := coalesce(m.min_innings_pitched_per_week::integer, 0) * 3;
    outs_a := coalesce((stats_a ->> 'p_outs')::numeric, 0);
    outs_b := coalesce((stats_b ->> 'p_outs')::numeric, 0);
    under_a := outs_a < min_outs;
    under_b := outs_b < min_outs;
    ord := 0;

    -- 打擊類別
    for cat in select jsonb_array_elements_text(m.batter_stat_categories) loop
      ord := ord + 1;
      full_name := trim(cat);
      abbrev := lower(substring(cat from '\(([^)]+)\)$'));
      col := 'b_' || replace(replace(abbrev, '+', ''), ' ', '');
      va := coalesce((stats_a ->> col)::numeric, 0);
      vb := coalesce((stats_b ->> col)::numeric, 0);
      select * into sa, sb, ties from public.fn_compare_category_scores(col, va, vb, lower_list, 0::numeric, 0::numeric, 0);
      res := case when sa = 1 then 'a' when sb = 1 then 'b' else 'tie' end;
      if is_fp then
        w := coalesce((weights ->> ('batter_' || full_name))::numeric, 0);
        pa := va * w; pb := vb * w;
      else
        pa := sa; pb := sb;
      end if;
      insert into public.archived_matchup_categories (matchup_id, league_id, week_number, category_type, category_name, col_name, sort_order, value_a, value_b, result, points_a, points_b, under_ip_a, under_ip_b)
      values (m.id, m.league_id, m.week_number, 'batter', full_name, col, ord, va, vb, res, pa, pb, false, false);
      n := n + 1;
    end loop;

    -- 投手類別
    for cat in select jsonb_array_elements_text(m.pitcher_stat_categories) loop
      ord := ord + 1;
      full_name := trim(cat);
      abbrev := lower(substring(cat from '\(([^)]+)\)$'));
      abbrev := replace(replace(replace(abbrev, '+', ''), ' ', ''), '/', '');
      col := 'p_' || abbrev;
      if abbrev = 'ip' then
        va := outs_a / 3.0; vb := outs_b / 3.0; col := 'p_ip';
      elsif abbrev = 'out' then
        va := outs_a; vb := outs_b; col := 'p_outs';
      elsif abbrev = 'kbb' then
        col := 'p_k/bb';
        va := coalesce((stats_a ->> 'p_k/bb')::numeric, 0);
        vb := coalesce((stats_b ->> 'p_k/bb')::numeric, 0);
        if not is_fp then
          if coalesce((stats_a ->> 'p_bb')::numeric, 0) = 0 and coalesce((stats_a ->> 'p_k')::numeric, 0) > 0 then va := 999999; end if;
          if coalesce((stats_b ->> 'p_bb')::numeric, 0) = 0 and coalesce((stats_b ->> 'p_k')::numeric, 0) > 0 then vb := 999999; end if;
        end if;
      else
        if abbrev = 'k9' then col := 'p_k/9';
        elsif abbrev = 'bb9' then col := 'p_bb/9';
        elsif abbrev = 'h9' then col := 'p_h/9';
        end if;
        va := coalesce((stats_a ->> col)::numeric, 0);
        vb := coalesce((stats_b ->> col)::numeric, 0);
      end if;

      if under_a and under_b then
        res := 'tie';
      elsif under_a then
        res := 'b';
      elsif under_b then
        res := 'a';
      else
        select * into sa, sb, ties from public.fn_compare_category_scores(col, va, vb, lower_list, 0::numeric, 0::numeric, 0);
        res := case when sa = 1 then 'a' when sb = 1 then 'b' else 'tie' end;
      end if;

      if is_fp then
        w := coalesce((weights ->> ('pitcher_' || full_name))::numeric, 0);
        pa := case when under_a then 0 else round(va * w, 2) end;
        pb := case when under_b then 0 else round(vb * w, 2) end;
      else
        pa := case when res = 'a' then 1 else 0 end;
        pb := case when res = 'b' then 1 else 0 end;
      end if;
      insert into public.archived_matchup_categories (matchup_id, league_id, week_number, category_type, category_name, col_name, sort_order, value_a, value_b, result, points_a, points_b, under_ip_a, under_ip_b)
      values (m.id, m.league_id, m.week_number, 'pitcher', full_name, col, ord, va, vb, res, pa, pb, under_a, under_b);
      n := n + 1;
    end loop;
  end loop;
  return n;
end;
$$;
revoke all on function public.archive_matchup_categories() from public, anon, authenticated;
grant execute on function public.archive_matchup_categories() to service_role;

select public.archive_matchup_categories();

-- ── 4. 檢視改成「已封存讀固定資料、進行中照舊計算」 ─────────────────────────
-- 4a. 每週球隊數據：原本的檢視改名保留，新的 v_weekly_manager_stats 合併兩邊
do $$
begin
  if to_regclass('public.v_weekly_manager_stats_calc') is null then
    alter view public.v_weekly_manager_stats rename to v_weekly_manager_stats_calc;
  end if;
end $$;

create or replace view public.v_weekly_manager_stats as
  select a.* from public.archived_weekly_manager_stats a
  union all
  select c.* from public.v_weekly_manager_stats_calc c
  where not exists (select 1 from public.archived_leagues al where al.league_id = c.league_id);
revoke all on public.v_weekly_manager_stats from anon, authenticated;
grant all on public.v_weekly_manager_stats to service_role;
revoke all on public.v_weekly_manager_stats_calc from anon, authenticated;
grant all on public.v_weekly_manager_stats_calc to service_role;

-- 4b. 戰績：實體化檢視改名保留（排程繼續刷新它們），新的檢視合併兩邊
do $$
begin
  if to_regclass('public.mv_league_standings') is null then
    alter materialized view public.v_league_standings rename to mv_league_standings;
  end if;
  if to_regclass('public.mv_live_league_standings') is null then
    alter materialized view public.v_live_league_standings rename to mv_live_league_standings;
  end if;
end $$;

create or replace view public.v_league_standings as
  select a.* from public.archived_league_standings a
  union all
  select m.* from public.mv_league_standings m
  where not exists (select 1 from public.archived_leagues al where al.league_id = m.league_id);
-- 歷史戰績不需要 LIVE：已封存聯盟的 live 戰績＝最終戰績
create or replace view public.v_live_league_standings as
  select a.* from public.archived_league_standings a
  union all
  select m.* from public.mv_live_league_standings m
  where not exists (select 1 from public.archived_leagues al where al.league_id = m.league_id);
revoke all on public.v_league_standings, public.v_live_league_standings from anon, authenticated;
grant all on public.v_league_standings, public.v_live_league_standings to service_role;

-- ── 5. 排程與函式：不再重算已封存的聯盟，刷新改名後的實體化檢視 ───────────────────
create or replace function public.refresh_standings_and_eligibility()
 returns void
 language plpgsql
as $function$
begin
    refresh materialized view concurrently public.v_batter_positions;
    refresh materialized view concurrently public.v_pitcher_positions;
    refresh materialized view concurrently public.mv_league_standings;
    raise notice '所有物化視圖已於台灣時間 00:30 更新完成';
end;
$function$;

create or replace function public.refresh_v_league_standings(target_league_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  _caller uuid;
  _allowed boolean;
begin
  _caller := auth.uid();
  if _caller is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if target_league_id is null then
    raise exception 'target_league_id is required' using errcode = '22004';
  end if;
  select exists (
    select 1 from public.league_members lm
    where lm.league_id = target_league_id and lm.manager_id = _caller and lm.role in ('Commissioner', 'Co-Commissioner')
  ) into _allowed;
  if not _allowed then
    raise exception 'Forbidden: only Commissioner or Co-Commissioner can refresh standings' using errcode = '42501';
  end if;
  refresh materialized view public.mv_league_standings;
  return jsonb_build_object('success', true, 'league_id', target_league_id, 'refreshed_at', timezone('utc', now()));
end;
$function$;

do $$
declare j record;
begin
  for j in select jobid, jobname, command from cron.job where command ilike '%v_league_standings%' or command ilike '%v_live_league_standings%' loop
    perform cron.alter_job(j.jobid, command := replace(replace(j.command, 'public.v_live_league_standings', 'public.mv_live_league_standings'), 'public.v_league_standings', 'public.mv_league_standings'));
  end loop;
exception when others then
  raise notice '排程更新失敗（沒有 pg_cron？）：%', sqlerrm;
end $$;

-- update_matchup_scores：跳過已封存的聯盟（其他邏輯完全不變）
do $$
declare
  d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'update_matchup_scores';
  if d is null then raise exception 'update_matchup_scores 不存在'; end if;
  if d not like '%archived_leagues%' then
    -- 在 FOR 迴圈查詢的 WHERE 後面加一個條件（迴圈裡原本的三個 OR 條件用括號包起來）
    -- （函式內容可能是 CRLF 換行，所以用正規表示式，不受換行格式影響）
    d := regexp_replace(d, 'WHERE\s*(\r?\n\s*-- 1\.)', 'WHERE NOT EXISTS (SELECT 1 FROM public.archived_leagues al WHERE al.league_id = m.league_id) AND (\1');
    d := regexp_replace(d, '(\(m\.winner_manager_id IS NULL AND m\.manager_id_b IS NOT NULL\))(\s*LOOP)', E'\\1\n    )\\2');
    if d not like '%archived_leagues%' then raise exception '無法修改 update_matchup_scores（內容和預期不同），請手動加入 archived_leagues 排除條件'; end if;
    execute d;
  end if;
end $$;

-- ── 6. 之後封存新賽季（例如 2027）用的函式 ───────────────────────────────────
-- 把某賽季已結束、尚未封存的聯盟加進 archived_leagues，並把它們目前的每週數據、戰績、各類別勝負寫成固定資料。
-- 注意：要在「刪除每日陣容」之前執行，因為每週數據是用每日陣容算出來的。
create or replace function public.archive_season(p_season integer)
returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  added integer; w integer; s integer; c integer;
begin
  create temp table _new_archive on commit drop as
    select st.league_id from public.league_statuses st
    where st.status = 'finished' and not exists (select 1 from public.archived_leagues a where a.league_id = st.league_id);
  insert into public.archived_leagues (league_id, season) select league_id, p_season from _new_archive;
  get diagnostics added = row_count;

  -- 用「計算用」的檢視把新封存聯盟的數據寫成固定資料
  insert into public.archived_weekly_manager_stats select c.* from public.v_weekly_manager_stats_calc c where c.league_id in (select league_id from _new_archive) on conflict do nothing;
  get diagnostics w = row_count;
  insert into public.archived_league_standings select m.* from public.mv_league_standings m where m.league_id in (select league_id from _new_archive) on conflict do nothing;
  get diagnostics s = row_count;
  c := public.archive_matchup_categories();
  return jsonb_build_object('season', p_season, 'leagues', added, 'weekly_stats', w, 'standings', s, 'category_rows_total', c);
end;
$$;
revoke all on function public.archive_season(integer) from public, anon, authenticated;
grant execute on function public.archive_season(integer) to service_role;

notify pgrst, 'reload schema';
