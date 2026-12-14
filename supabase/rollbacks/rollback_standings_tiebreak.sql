-- 還原：把 mv_league_standings 改回舊的排名（勝率 → 勝場 → 總得分，並列同名次）。
-- 抽籤欄位與函式保留無害；要一併移除請取消最下面的註解。
begin;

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
    rank() OVER (PARTITION BY lm.league_id ORDER BY (
        CASE
            WHEN (COALESCE(cr.wins, 0::numeric) + COALESCE(cr.losses, 0::numeric) + COALESCE(cr.ties, 0::bigint)::numeric) = 0::numeric THEN 0::numeric
            ELSE (COALESCE(cr.wins, 0::numeric) + 0.5 * COALESCE(cr.ties, 0::bigint)::numeric) / (COALESCE(cr.wins, 0::numeric) + COALESCE(cr.losses, 0::numeric) + COALESCE(cr.ties, 0::bigint)::numeric)
        END) DESC, cr.wins DESC, cr.sort_points DESC) AS rank,
    (((COALESCE(cr.wins, 0::numeric) || '-'::text) || COALESCE(cr.losses, 0::numeric)) || '-'::text) || COALESCE(cr.ties, 0::bigint) AS record_display,
    COALESCE(fs.result_code || fs.streak_len, '-'::text) AS streak
   FROM league_members lm
     LEFT JOIN calculated_records cr ON lm.league_id = cr.league_id AND lm.manager_id = cr.manager_id
     LEFT JOIN final_streaks fs ON lm.league_id = fs.league_id AND lm.manager_id = fs.manager_id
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

-- drop table if exists public.standings_rank_legacy;  -- 已結束聯盟的舊名次快照（回到舊規則後用不到）
-- drop function if exists public.standings_tiebreak_ranks(uuid);
-- drop function if exists public.standings_tb_resolve(uuid, boolean, uuid[]);
-- drop function if exists public.standings_tb_split(uuid, boolean, uuid[], numeric[]);
-- drop function if exists public.standings_tb_sides(uuid, boolean);
-- alter table public.league_members drop column if exists tiebreak_lot;
commit;
