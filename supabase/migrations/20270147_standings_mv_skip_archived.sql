-- #225：排名物化視圖不再計算已封存（archived_leagues）的聯盟。物化視圖不能 CREATE OR REPLACE，所以：
--   依序 drop 兩個檢視（v_league_standings／v_live_league_standings，它們讀物化視圖）→ drop 兩個物化視圖 → 以「加上排除封存聯盟」的定義重建
--   → 重建唯一索引（REFRESH ... CONCURRENTLY 需要）→ 重建兩個檢視（定義、欄位不變）→ 還原權限。要在同一個交易內執行（SQL Editor 一次貼上整段即可）。
-- 封存聯盟的戰績只讀 archived_league_standings（v_league_standings 本來就是這樣），所以對外查詢結果不變。
-- ⚠️ 注意：archive_season() 是在寫入 archived_leagues 之後、「不刷新」物化視圖的情況下，從 mv_league_standings 複製戰績。
--     所以封存前不要先刷新排名視圖，也不要把這個順序改掉；否則剛封存的聯盟會從物化視圖消失、戰績複製不到。
-- 可重複執行。還原：rollback_standings_mv_skip_archived.sql（重建成原本涵蓋全部聯盟的定義）。

drop view if exists public.v_league_standings;
drop view if exists public.v_live_league_standings;
drop materialized view if exists public.mv_league_standings;
drop materialized view if exists public.mv_live_league_standings;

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
           FROM (league_matchups m
             JOIN league_settings ls ON ((m.league_id = ls.league_id)))
          WHERE (NOT EXISTS (SELECT 1 FROM archived_leagues al WHERE al.league_id = m.league_id) AND (m.week_type = 'regular_season'::text) AND ((m.winner_manager_id IS NOT NULL) OR (m.is_tie = true)))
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
           FROM (league_matchups m
             JOIN league_settings ls ON ((m.league_id = ls.league_id)))
          WHERE (NOT EXISTS (SELECT 1 FROM archived_leagues al WHERE al.league_id = m.league_id) AND (m.week_type = 'regular_season'::text) AND (m.manager_id_b IS NOT NULL) AND ((m.winner_manager_id IS NOT NULL) OR (m.is_tie = true)))
        ), calculated_records AS (
         SELECT matchup_rows.league_id,
            matchup_rows.manager_id,
            sum(
                CASE
                    WHEN (matchup_rows.scoring_type = 'Head-to-Head'::text) THEN matchup_rows.my_score
                    ELSE (
                    CASE
                        WHEN (matchup_rows.winner_manager_id = matchup_rows.manager_id) THEN 1
                        ELSE 0
                    END)::numeric
                END) AS wins,
            sum(
                CASE
                    WHEN (matchup_rows.scoring_type = 'Head-to-Head'::text) THEN matchup_rows.opp_score
                    ELSE (
                    CASE
                        WHEN ((matchup_rows.winner_manager_id <> matchup_rows.manager_id) AND (matchup_rows.is_tie = false)) THEN 1
                        ELSE 0
                    END)::numeric
                END) AS losses,
            sum(
                CASE
                    WHEN (matchup_rows.scoring_type = 'Head-to-Head'::text) THEN matchup_rows.tie_categories_count
                    ELSE
                    CASE
                        WHEN (matchup_rows.is_tie = true) THEN 1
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
                    WHEN (matchup_rows.winner_manager_id = matchup_rows.manager_id) THEN 'W'::text
                    WHEN (matchup_rows.is_tie = true) THEN 'T'::text
                    ELSE 'L'::text
                END AS result_code
           FROM matchup_rows
        ), grouped_streaks AS (
         SELECT raw_results.league_id,
            raw_results.manager_id,
            raw_results.week_number,
            raw_results.result_code,
            (row_number() OVER (PARTITION BY raw_results.league_id, raw_results.manager_id ORDER BY raw_results.week_number DESC) - row_number() OVER (PARTITION BY raw_results.league_id, raw_results.manager_id, raw_results.result_code ORDER BY raw_results.week_number DESC)) AS grp
           FROM raw_results
        ), strict_ranks AS (
         SELECT l.league_id,
            t.manager_id,
            t.rnk
           FROM (( SELECT DISTINCT league_members.league_id
                   FROM league_members
                  WHERE (NOT EXISTS (SELECT 1 FROM archived_leagues al WHERE al.league_id = league_members.league_id)) AND (NOT (league_members.league_id IN ( SELECT standings_rank_legacy.league_id
                           FROM standings_rank_legacy)))) l
             CROSS JOIN LATERAL standings_tiebreak_ranks(l.league_id) t(manager_id, rnk))
        ), final_streaks AS (
         SELECT grouped_streaks.league_id,
            grouped_streaks.manager_id,
            grouped_streaks.result_code,
            count(*) AS streak_len
           FROM grouped_streaks
          WHERE (grouped_streaks.grp = 0)
          GROUP BY grouped_streaks.league_id, grouped_streaks.manager_id, grouped_streaks.result_code
        )
 SELECT lm.league_id,
    lm.manager_id,
    lm.nickname,
    COALESCE(cr.wins, (0)::numeric) AS wins,
    COALESCE(cr.losses, (0)::numeric) AS losses,
    COALESCE(cr.ties, (0)::bigint) AS ties,
        CASE
            WHEN (((COALESCE(cr.wins, (0)::numeric) + COALESCE(cr.losses, (0)::numeric)) + (COALESCE(cr.ties, (0)::bigint))::numeric) = (0)::numeric) THEN 0.000
            ELSE round(((COALESCE(cr.wins, (0)::numeric) + (0.5 * (COALESCE(cr.ties, (0)::bigint))::numeric)) / ((COALESCE(cr.wins, (0)::numeric) + COALESCE(cr.losses, (0)::numeric)) + (COALESCE(cr.ties, (0)::bigint))::numeric)), 3)
        END AS win_pct,
    COALESCE(lg.rank, tr.rnk, (1)::bigint) AS rank,
    ((((COALESCE(cr.wins, (0)::numeric) || '-'::text) || COALESCE(cr.losses, (0)::numeric)) || '-'::text) || COALESCE(cr.ties, (0)::bigint)) AS record_display,
    COALESCE((fs.result_code || fs.streak_len), '-'::text) AS streak
   FROM ((((league_members lm
     LEFT JOIN calculated_records cr ON (((lm.league_id = cr.league_id) AND (lm.manager_id = cr.manager_id))))
     LEFT JOIN final_streaks fs ON (((lm.league_id = fs.league_id) AND (lm.manager_id = fs.manager_id))))
     LEFT JOIN strict_ranks tr ON (((lm.league_id = tr.league_id) AND (lm.manager_id = tr.manager_id))))
     LEFT JOIN standings_rank_legacy lg ON (((lm.league_id = lg.league_id) AND (lm.manager_id = lg.manager_id))))
  WHERE NOT EXISTS (SELECT 1 FROM archived_leagues al WHERE al.league_id = lm.league_id) with data;
create unique index idx_v_league_standings_unique on public.mv_league_standings (league_id, manager_id);

create materialized view public.mv_live_league_standings as
WITH matchup_rows AS (
         SELECT m.league_id,
            m.week_number,
            m.manager_id_a AS manager_id,
            m.score_a AS my_score,
            m.score_b AS opp_score,
                CASE
                    WHEN (m.winner_manager_id IS NOT NULL) THEN m.winner_manager_id
                    WHEN (m.score_a > m.score_b) THEN m.manager_id_a
                    WHEN (m.score_b > m.score_a) THEN m.manager_id_b
                    ELSE NULL::uuid
                END AS live_winner_id,
                CASE
                    WHEN (m.is_tie = true) THEN true
                    WHEN ((m.winner_manager_id IS NULL) AND (m.score_a = m.score_b) AND ((m.score_a <> (0)::numeric) OR (m.score_b <> (0)::numeric))) THEN true
                    ELSE false
                END AS live_is_tie,
            m.tie_categories_count,
            ls.scoring_type
           FROM (league_matchups m
             JOIN league_settings ls ON ((m.league_id = ls.league_id)))
          WHERE (NOT EXISTS (SELECT 1 FROM archived_leagues al WHERE al.league_id = m.league_id) AND (m.week_type = 'regular_season'::text) AND ((m.score_a <> (0)::numeric) OR (m.score_b <> (0)::numeric) OR (m.winner_manager_id IS NOT NULL) OR (m.is_tie = true)))
        UNION ALL
         SELECT m.league_id,
            m.week_number,
            m.manager_id_b AS manager_id,
            m.score_b AS my_score,
            m.score_a AS opp_score,
                CASE
                    WHEN (m.winner_manager_id IS NOT NULL) THEN m.winner_manager_id
                    WHEN (m.score_b > m.score_a) THEN m.manager_id_b
                    WHEN (m.score_a > m.score_b) THEN m.manager_id_a
                    ELSE NULL::uuid
                END AS live_winner_id,
                CASE
                    WHEN (m.is_tie = true) THEN true
                    WHEN ((m.winner_manager_id IS NULL) AND (m.score_b = m.score_a) AND ((m.score_b <> (0)::numeric) OR (m.score_a <> (0)::numeric))) THEN true
                    ELSE false
                END AS live_is_tie,
            m.tie_categories_count,
            ls.scoring_type
           FROM (league_matchups m
             JOIN league_settings ls ON ((m.league_id = ls.league_id)))
          WHERE (NOT EXISTS (SELECT 1 FROM archived_leagues al WHERE al.league_id = m.league_id) AND (m.week_type = 'regular_season'::text) AND (m.manager_id_b IS NOT NULL) AND ((m.score_b <> (0)::numeric) OR (m.score_a <> (0)::numeric) OR (m.winner_manager_id IS NOT NULL) OR (m.is_tie = true)))
        ), calculated_records AS (
         SELECT matchup_rows.league_id,
            matchup_rows.manager_id,
            sum(
                CASE
                    WHEN (matchup_rows.scoring_type = 'Head-to-Head'::text) THEN matchup_rows.my_score
                    ELSE (
                    CASE
                        WHEN (matchup_rows.live_winner_id = matchup_rows.manager_id) THEN 1
                        ELSE 0
                    END)::numeric
                END) AS wins,
            sum(
                CASE
                    WHEN (matchup_rows.scoring_type = 'Head-to-Head'::text) THEN matchup_rows.opp_score
                    ELSE (
                    CASE
                        WHEN ((matchup_rows.live_winner_id <> matchup_rows.manager_id) AND (matchup_rows.live_is_tie = false)) THEN 1
                        ELSE 0
                    END)::numeric
                END) AS losses,
            sum(
                CASE
                    WHEN (matchup_rows.scoring_type = 'Head-to-Head'::text) THEN matchup_rows.tie_categories_count
                    ELSE
                    CASE
                        WHEN (matchup_rows.live_is_tie = true) THEN 1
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
                    WHEN (matchup_rows.live_winner_id = matchup_rows.manager_id) THEN 'W'::text
                    WHEN (matchup_rows.live_is_tie = true) THEN 'T'::text
                    ELSE 'L'::text
                END AS result_code
           FROM matchup_rows
        ), grouped_streaks AS (
         SELECT raw_results.league_id,
            raw_results.manager_id,
            raw_results.week_number,
            raw_results.result_code,
            (row_number() OVER (PARTITION BY raw_results.league_id, raw_results.manager_id ORDER BY raw_results.week_number DESC) - row_number() OVER (PARTITION BY raw_results.league_id, raw_results.manager_id, raw_results.result_code ORDER BY raw_results.week_number DESC)) AS grp
           FROM raw_results
        ), final_streaks AS (
         SELECT grouped_streaks.league_id,
            grouped_streaks.manager_id,
            grouped_streaks.result_code,
            count(*) AS streak_len
           FROM grouped_streaks
          WHERE (grouped_streaks.grp = 0)
          GROUP BY grouped_streaks.league_id, grouped_streaks.manager_id, grouped_streaks.result_code
        )
 SELECT lm.league_id,
    lm.manager_id,
    lm.nickname,
    COALESCE(cr.wins, (0)::numeric) AS wins,
    COALESCE(cr.losses, (0)::numeric) AS losses,
    COALESCE(cr.ties, (0)::bigint) AS ties,
        CASE
            WHEN (((COALESCE(cr.wins, (0)::numeric) + COALESCE(cr.losses, (0)::numeric)) + (COALESCE(cr.ties, (0)::bigint))::numeric) = (0)::numeric) THEN 0.000
            ELSE round(((COALESCE(cr.wins, (0)::numeric) + (0.5 * (COALESCE(cr.ties, (0)::bigint))::numeric)) / ((COALESCE(cr.wins, (0)::numeric) + COALESCE(cr.losses, (0)::numeric)) + (COALESCE(cr.ties, (0)::bigint))::numeric)), 3)
        END AS win_pct,
    rank() OVER (PARTITION BY lm.league_id ORDER BY
        CASE
            WHEN (((COALESCE(cr.wins, (0)::numeric) + COALESCE(cr.losses, (0)::numeric)) + (COALESCE(cr.ties, (0)::bigint))::numeric) = (0)::numeric) THEN (0)::numeric
            ELSE ((COALESCE(cr.wins, (0)::numeric) + (0.5 * (COALESCE(cr.ties, (0)::bigint))::numeric)) / ((COALESCE(cr.wins, (0)::numeric) + COALESCE(cr.losses, (0)::numeric)) + (COALESCE(cr.ties, (0)::bigint))::numeric))
        END DESC, cr.wins DESC, cr.sort_points DESC) AS rank,
    ((((COALESCE(cr.wins, (0)::numeric) || '-'::text) || COALESCE(cr.losses, (0)::numeric)) || '-'::text) || COALESCE(cr.ties, (0)::bigint)) AS record_display,
    COALESCE((fs.result_code || fs.streak_len), '-'::text) AS streak
   FROM ((league_members lm
     LEFT JOIN calculated_records cr ON (((lm.league_id = cr.league_id) AND (lm.manager_id = cr.manager_id))))
     LEFT JOIN final_streaks fs ON (((lm.league_id = fs.league_id) AND (lm.manager_id = fs.manager_id))))
  WHERE NOT EXISTS (SELECT 1 FROM archived_leagues al WHERE al.league_id = lm.league_id) with data;
create unique index idx_v_live_standings_unique on public.mv_live_league_standings (league_id, manager_id);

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
  WHERE (NOT (EXISTS ( SELECT 1
           FROM archived_leagues al
          WHERE (al.league_id = m.league_id))));

create view public.v_live_league_standings as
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
   FROM mv_live_league_standings m
  WHERE (NOT (EXISTS ( SELECT 1
           FROM archived_leagues al
          WHERE (al.league_id = m.league_id))));

-- 權限與原本相同：只有 postgres 與 service_role
revoke all on public.mv_league_standings, public.mv_live_league_standings, public.v_league_standings, public.v_live_league_standings from public, anon, authenticated;
grant all on public.mv_league_standings, public.mv_live_league_standings, public.v_league_standings, public.v_live_league_standings to service_role;
insert into public.schema_migrations (version) values ('20270147_standings_mv_skip_archived') on conflict do nothing;
notify pgrst, 'reload schema';
