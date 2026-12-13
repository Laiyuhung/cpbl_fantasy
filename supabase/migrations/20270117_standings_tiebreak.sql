-- 戰績表同分排序：勝率相同 → 例行賽對戰 → 上一週淨分 → 抽籤。
-- 由維護者在 Supabase SQL Editor 執行（單一交易）。還原用 rollback_standings_tiebreak.sql。
-- 已結束的聯盟維持舊名次：這些聯盟當初的季後賽種子與最終名次是用舊規則排的，所以套用前先把「現在已結束（尚未封存）」
-- 聯盟的名次存進 standings_rank_legacy，新的 mv_league_standings 對這些聯盟直接沿用這份名次，只有進行中與之後的聯盟才用新規則。
begin;

-- 0) 已結束聯盟的舊名次快照（只在第一次執行時建立；重複執行不會用新規則的名次覆蓋它）
do $legacy$
begin
  if to_regclass('public.standings_rank_legacy') is null then
    create table public.standings_rank_legacy (
      league_id  uuid   not null,
      manager_id uuid   not null,
      rank       bigint not null,
      primary key (league_id, manager_id)
    );
    alter table public.standings_rank_legacy enable row level security;
    revoke all on public.standings_rank_legacy from public, anon, authenticated;
    grant all on public.standings_rank_legacy to service_role;
    insert into public.standings_rank_legacy (league_id, manager_id, rank)
      select m.league_id, m.manager_id, m.rank
        from public.mv_league_standings m
        join public.league_statuses st on st.league_id = m.league_id
       where st.status = 'finished'
         and not exists (select 1 from public.archived_leagues al where al.league_id = m.league_id);
  end if;
end
$legacy$;

-- 1) 每位成員一個固定的抽籤籤號（加入後不再變動，所以名次不會每次重算就跳動）
alter table public.league_members
  add column if not exists tiebreak_lot double precision not null default random();

-- 2) 例行賽每場對戰攤成「每位球員一列」。
--    Head-to-Head（類別制）：w/l/t = 類別勝/敗/平；其他計分方式：w/l/t = 該場 1/0。
create or replace function public.standings_tb_sides(p_league uuid, p_cat boolean)
returns table(mid uuid, oid uuid, wk integer, w numeric, l numeric, t numeric, net numeric)
language sql stable as $fn$
  select m.manager_id_a, m.manager_id_b, m.week_number::integer,
         case when p_cat then coalesce(m.score_a, 0)
              else coalesce(m.winner_manager_id = m.manager_id_a, false)::int::numeric end,
         case when p_cat then coalesce(m.score_b, 0)
              else (m.winner_manager_id is not null and m.winner_manager_id <> m.manager_id_a
                    and coalesce(m.is_tie, false) = false)::int::numeric end,
         case when p_cat then coalesce(m.tie_categories_count, 0)::numeric
              else coalesce(m.is_tie, false)::int::numeric end,
         case when m.manager_id_b is null then 0::numeric
              else coalesce(m.score_a, 0) - coalesce(m.score_b, 0) end
    from public.league_matchups m
   where m.league_id = p_league and m.week_type = 'regular_season'
     and (m.winner_manager_id is not null or m.is_tie = true)
  union all
  select m.manager_id_b, m.manager_id_a, m.week_number::integer,
         case when p_cat then coalesce(m.score_b, 0)
              else coalesce(m.winner_manager_id = m.manager_id_b, false)::int::numeric end,
         case when p_cat then coalesce(m.score_a, 0)
              else (m.winner_manager_id is not null and m.winner_manager_id <> m.manager_id_b
                    and coalesce(m.is_tie, false) = false)::int::numeric end,
         case when p_cat then coalesce(m.tie_categories_count, 0)::numeric
              else coalesce(m.is_tie, false)::int::numeric end,
         coalesce(m.score_b, 0) - coalesce(m.score_a, 0)
    from public.league_matchups m
   where m.league_id = p_league and m.week_type = 'regular_season'
     and m.manager_id_b is not null
     and (m.winner_manager_id is not null or m.is_tie = true)
$fn$;

-- 3) 依 keys 由大到小切開；全部相同回傳 null（交給下一關）；
--    有切開的話，每個「仍同分的小組」從第一關（對戰）重新比。
create or replace function public.standings_tb_split(p_league uuid, p_cat boolean, p_ids uuid[], p_keys numeric[])
returns uuid[]
language plpgsql stable as $fn$
declare
  rec record;
  grp uuid[] := '{}';
  prev numeric;
  res uuid[] := '{}';
  first_row boolean := true;
begin
  if (select count(distinct k) from unnest(p_keys) k) <= 1 then
    return null;
  end if;
  for rec in
    select u.id, u.k from unnest(p_ids, p_keys) as u(id, k) order by u.k desc, u.id
  loop
    if not first_row and rec.k is distinct from prev then
      res := res || public.standings_tb_resolve(p_league, p_cat, grp);
      grp := '{}';
    end if;
    grp := grp || rec.id;
    prev := rec.k;
    first_row := false;
  end loop;
  res := res || public.standings_tb_resolve(p_league, p_cat, grp);
  return res;
end
$fn$;

-- 4) 解開一組「勝率完全相同」的球員，回傳由高到低排序的 manager_id 陣列。
--    ① 這組球員彼此之間的例行賽對戰（沒交手過的算 0.5）
--    ② 各自「最近一次已結算對戰」的淨分（自己得分 − 對手得分）
--    ③ 抽籤（league_members.tiebreak_lot，固定值）
create or replace function public.standings_tb_resolve(p_league uuid, p_cat boolean, p_ids uuid[])
returns uuid[]
language plpgsql stable as $fn$
declare
  ids uuid[];
  keys numeric[];
  r uuid[];
begin
  if coalesce(array_length(p_ids, 1), 0) <= 1 then
    return coalesce(p_ids, '{}');
  end if;

  -- ① 對戰
  select array_agg(x.id order by x.id), array_agg(x.k order by x.id) into ids, keys
    from (
      select u.id,
             case when coalesce(sum(s.w + s.l + s.t), 0) = 0 then 0.5
                  else round((sum(s.w) + 0.5 * sum(s.t)) / sum(s.w + s.l + s.t), 9) end as k
        from unnest(p_ids) as u(id)
        left join public.standings_tb_sides(p_league, p_cat) s
               on s.mid = u.id and s.oid = any(p_ids)
       group by u.id
    ) x;
  r := public.standings_tb_split(p_league, p_cat, ids, keys);
  if r is not null then return r; end if;

  -- ② 上一週淨分
  select array_agg(x.id order by x.id), array_agg(x.k order by x.id) into ids, keys
    from (
      select u.id,
             coalesce((select sum(s.net)
                         from public.standings_tb_sides(p_league, p_cat) s
                        where s.mid = u.id
                          and s.wk = (select max(s2.wk) from public.standings_tb_sides(p_league, p_cat) s2
                                       where s2.mid = u.id)), 0) as k
        from unnest(p_ids) as u(id)
    ) x;
  r := public.standings_tb_split(p_league, p_cat, ids, keys);
  if r is not null then return r; end if;

  -- ③ 抽籤
  select array_agg(lm.manager_id order by lm.tiebreak_lot desc, lm.manager_id) into r
    from public.league_members lm
   where lm.league_id = p_league and lm.manager_id = any(p_ids);
  return coalesce(r, p_ids);
end
$fn$;

-- 5) 一個聯盟的嚴格名次（1..n，無並列）。整季都還沒有已結算對戰時，所有人並列第 1（與舊行為相同）。
create or replace function public.standings_tiebreak_ranks(p_league uuid)
returns table(manager_id uuid, rnk bigint)
language plpgsql stable as $fn$
declare
  cat boolean;
  ordered uuid[] := '{}';
  rec record;
  grp uuid[] := '{}';
  prev numeric;
  first_row boolean := true;
begin
  select (ls.scoring_type = 'Head-to-Head') into cat
    from public.league_settings ls where ls.league_id = p_league;
  cat := coalesce(cat, false);

  if not exists (select 1 from public.standings_tb_sides(p_league, cat)) then
    return query select lm.manager_id, 1::bigint from public.league_members lm where lm.league_id = p_league;
    return;
  end if;

  for rec in
    select lm.manager_id as mid,
           case when coalesce(sum(s.w + s.l + s.t), 0) = 0 then 0::numeric
                else round((2 * sum(s.w) + sum(s.t)) / (2 * sum(s.w + s.l + s.t)), 9) end as pk
      from public.league_members lm
      left join public.standings_tb_sides(p_league, cat) s on s.mid = lm.manager_id
     where lm.league_id = p_league
     group by lm.manager_id
     order by pk desc, lm.manager_id
  loop
    if not first_row and rec.pk is distinct from prev then
      ordered := ordered || public.standings_tb_resolve(p_league, cat, grp);
      grp := '{}';
    end if;
    grp := grp || rec.mid;
    prev := rec.pk;
    first_row := false;
  end loop;
  if not first_row then
    ordered := ordered || public.standings_tb_resolve(p_league, cat, grp);
  end if;

  return query select o.id, o.ord from unnest(ordered) with ordinality as o(id, ord);
end
$fn$;

revoke all on function public.standings_tb_sides(uuid, boolean) from public, anon, authenticated;
revoke all on function public.standings_tb_split(uuid, boolean, uuid[], numeric[]) from public, anon, authenticated;
revoke all on function public.standings_tb_resolve(uuid, boolean, uuid[]) from public, anon, authenticated;
revoke all on function public.standings_tiebreak_ranks(uuid) from public, anon, authenticated;
grant execute on function public.standings_tb_sides(uuid, boolean) to service_role;
grant execute on function public.standings_tb_split(uuid, boolean, uuid[], numeric[]) to service_role;
grant execute on function public.standings_tb_resolve(uuid, boolean, uuid[]) to service_role;
grant execute on function public.standings_tiebreak_ranks(uuid) to service_role;

drop view if exists public.v_league_standings;
drop materialized view if exists public.mv_league_standings;

create materialized view public.mv_league_standings as
WITH matchup_rows AS (
         SELECT m.league_id,
            m.week_number,
            m.manager_id_a AS manager_id,
            m.score_a AS my_score,
            m.score_b AS opp_score,
            m.tie_categories_count,
            m.winner_manager_id,
            m.is_tie,
            ls.scoring_type
           FROM league_matchups m
             JOIN league_settings ls ON m.league_id = ls.league_id
          WHERE m.week_type = 'regular_season'::text AND (m.winner_manager_id IS NOT NULL OR m.is_tie = true)
        UNION ALL
         SELECT m.league_id,
            m.week_number,
            m.manager_id_b AS manager_id,
            m.score_b AS my_score,
            m.score_a AS opp_score,
            m.tie_categories_count,
            m.winner_manager_id,
            m.is_tie,
            ls.scoring_type
           FROM league_matchups m
             JOIN league_settings ls ON m.league_id = ls.league_id
          WHERE m.week_type = 'regular_season'::text AND m.manager_id_b IS NOT NULL AND (m.winner_manager_id IS NOT NULL OR m.is_tie = true)
        ), calculated_records AS (
         SELECT matchup_rows.league_id,
            matchup_rows.manager_id,
            sum(
                CASE
                    WHEN matchup_rows.scoring_type = 'Head-to-Head'::text THEN matchup_rows.my_score
                    ELSE
                    CASE
                        WHEN matchup_rows.winner_manager_id = matchup_rows.manager_id THEN 1
                        ELSE 0
                    END::numeric
                END) AS wins,
            sum(
                CASE
                    WHEN matchup_rows.scoring_type = 'Head-to-Head'::text THEN matchup_rows.opp_score
                    ELSE
                    CASE
                        WHEN matchup_rows.winner_manager_id <> matchup_rows.manager_id AND matchup_rows.is_tie = false THEN 1
                        ELSE 0
                    END::numeric
                END) AS losses,
            sum(
                CASE
                    WHEN matchup_rows.scoring_type = 'Head-to-Head'::text THEN matchup_rows.tie_categories_count
                    ELSE
                    CASE
                        WHEN matchup_rows.is_tie = true THEN 1
                        ELSE 0
                    END
                END) AS ties,
            sum(matchup_rows.my_score) AS sort_points
           FROM matchup_rows
          GROUP BY matchup_rows.league_id, matchup_rows.manager_id
        ), raw_results AS (
         SELECT matchup_rows.league_id,
            matchup_rows.manager_id,
            matchup_rows.week_number,
                CASE
                    WHEN matchup_rows.winner_manager_id = matchup_rows.manager_id THEN 'W'::text
                    WHEN matchup_rows.is_tie = true THEN 'T'::text
                    ELSE 'L'::text
                END AS result_code
           FROM matchup_rows
        ), grouped_streaks AS (
         SELECT raw_results.league_id,
            raw_results.manager_id,
            raw_results.week_number,
            raw_results.result_code,
            row_number() OVER (PARTITION BY raw_results.league_id, raw_results.manager_id ORDER BY raw_results.week_number DESC) - row_number() OVER (PARTITION BY raw_results.league_id, raw_results.manager_id, raw_results.result_code ORDER BY raw_results.week_number DESC) AS grp
           FROM raw_results
        ), strict_ranks AS (
         SELECT l.league_id, t.manager_id, t.rnk
           FROM (SELECT DISTINCT league_id FROM league_members
                  WHERE league_id NOT IN (SELECT league_id FROM standings_rank_legacy)) l
             CROSS JOIN LATERAL standings_tiebreak_ranks(l.league_id) t
        ), final_streaks AS (
         SELECT grouped_streaks.league_id,
            grouped_streaks.manager_id,
            grouped_streaks.result_code,
            count(*) AS streak_len
           FROM grouped_streaks
          WHERE grouped_streaks.grp = 0
          GROUP BY grouped_streaks.league_id, grouped_streaks.manager_id, grouped_streaks.result_code
        )
 SELECT lm.league_id,
    lm.manager_id,
    lm.nickname,
    COALESCE(cr.wins, 0::numeric) AS wins,
    COALESCE(cr.losses, 0::numeric) AS losses,
    COALESCE(cr.ties, 0::bigint) AS ties,
        CASE
            WHEN (COALESCE(cr.wins, 0::numeric) + COALESCE(cr.losses, 0::numeric) + COALESCE(cr.ties, 0::bigint)::numeric) = 0::numeric THEN 0.000
            ELSE round((COALESCE(cr.wins, 0::numeric) + 0.5 * COALESCE(cr.ties, 0::bigint)::numeric) / (COALESCE(cr.wins, 0::numeric) + COALESCE(cr.losses, 0::numeric) + COALESCE(cr.ties, 0::bigint)::numeric), 3)
        END AS win_pct,
    COALESCE(lg.rank, tr.rnk, 1::bigint) AS rank,
    (((COALESCE(cr.wins, 0::numeric) || '-'::text) || COALESCE(cr.losses, 0::numeric)) || '-'::text) || COALESCE(cr.ties, 0::bigint) AS record_display,
    COALESCE(fs.result_code || fs.streak_len, '-'::text) AS streak
   FROM league_members lm
     LEFT JOIN calculated_records cr ON lm.league_id = cr.league_id AND lm.manager_id = cr.manager_id
     LEFT JOIN final_streaks fs ON lm.league_id = fs.league_id AND lm.manager_id = fs.manager_id
     LEFT JOIN strict_ranks tr ON lm.league_id = tr.league_id AND lm.manager_id = tr.manager_id
     LEFT JOIN standings_rank_legacy lg ON lm.league_id = lg.league_id AND lm.manager_id = lg.manager_id
with data;

create unique index idx_v_league_standings_unique on public.mv_league_standings (league_id, manager_id);

create view public.v_league_standings as
SELECT a.league_id,
    a.manager_id,
    a.nickname,
    a.wins,
    a.losses,
    a.ties,
    a.win_pct,
    a.rank,
    a.record_display,
    a.streak
   FROM archived_league_standings a
UNION ALL
 SELECT m.league_id,
    m.manager_id,
    m.nickname,
    m.wins,
    m.losses,
    m.ties,
    m.win_pct,
    m.rank,
    m.record_display,
    m.streak
   FROM mv_league_standings m
  WHERE NOT (EXISTS ( SELECT 1
           FROM archived_leagues al
          WHERE al.league_id = m.league_id));

revoke all on public.mv_league_standings from public, anon, authenticated;
revoke all on public.v_league_standings from public, anon, authenticated;
grant select on public.mv_league_standings to service_role;
grant select on public.v_league_standings to service_role;

commit;
