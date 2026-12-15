-- #229：2026 球季已結束、資料不會再變，把「2026 Season／2026 Spring Training」兩個區間物化（比照 mv_*_stats_2025），
--   讓 v_batting_summary／v_pitching_summary 每次查詢不再重新彙總整年的 batting_stats／pitching_stats。可重複執行。
--   還原：rollback_stats_summary_2026_mv.sql（把兩個 view 還原成原本的定義並 drop 兩個物化視圖）。
-- 做法（輸出的列與欄位完全不變）：
--   1. mv_batting_stats_2026／mv_pitching_stats_2026：內容是「現行 view 內部 unpivoted_2026 對這兩個區間的輸出」（和 mv_*_2025 同一種形狀：尚未計算 avg/ops 等的原始合計）。
--   2. view 的 current_agg 只讀 game_date >= least(今天-30, 2027-02-01) 的列（Today／昨天／近 7、14、30 天與 2027 兩個區間都落在這個範圍內）；
--      更早的列只用來保留「這位球員存在」（placeholder 列，game_date=1900-01-01、數值為 NULL），好讓 Today／2027 區間原本就會出現的「全空」列照舊出現。
--   3. unpivoted_2026 不再產生 2026 兩個區間，改由 combined_data 從物化視圖 UNION ALL 進來。
-- 之後若 2026 球季成績被更正，要手動：refresh materialized view public.mv_batting_stats_2026; refresh materialized view public.mv_pitching_stats_2026;
-- 欄位順序與名稱不變，所以相依的 v_batting_scoring／v_pitching_scoring 不用動。
create materialized view if not exists public.mv_batting_stats_2026 as
WITH params AS (
         SELECT ((now() AT TIME ZONE 'Asia/Taipei'::text))::date AS today
        ), current_agg AS (
         SELECT s.player_id,
            s.name,
            count(*) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS gp_today,
            sum(s.at_bats) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS ab_today,
            sum(s.runs) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS r_today,
            sum(s.hits) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS h_today,
            sum(s.rbis) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS rbi_today,
            sum(s.doubles) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS d_today,
            sum(s.triples) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS t_today,
            sum(s.home_runs) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS hr_today,
            sum(s.double_plays) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS gidp_today,
            sum(s.walks) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS bb_today,
            sum(s.ibb) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS ibb_today,
            sum(s.hbp) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS hbp_today,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS k_today,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS sh_today,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS sf_today,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS sb_today,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS cs_today,
            sum(s.errors) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS e_today,
            count(*) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS gp_yest,
            sum(s.at_bats) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS ab_yest,
            sum(s.runs) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS r_yest,
            sum(s.hits) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS h_yest,
            sum(s.rbis) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS rbi_yest,
            sum(s.doubles) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS d_yest,
            sum(s.triples) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS t_yest,
            sum(s.home_runs) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS hr_yest,
            sum(s.double_plays) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS gidp_yest,
            sum(s.walks) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS bb_yest,
            sum(s.ibb) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_yest,
            sum(s.hbp) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_yest,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS k_yest,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS sh_yest,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS sf_yest,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS sb_yest,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS cs_yest,
            sum(s.errors) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS e_yest,
            count(*) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS gp_l7,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS ab_l7,
            sum(s.runs) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS r_l7,
            sum(s.hits) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS h_l7,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS rbi_l7,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS d_l7,
            sum(s.triples) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS t_l7,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS hr_l7,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS gidp_l7,
            sum(s.walks) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS bb_l7,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_l7,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_l7,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS k_l7,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS sh_l7,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS sf_l7,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS sb_l7,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS cs_l7,
            sum(s.errors) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS e_l7,
            count(*) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS gp_l14,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS ab_l14,
            sum(s.runs) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS r_l14,
            sum(s.hits) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS h_l14,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS rbi_l14,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS d_l14,
            sum(s.triples) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS t_l14,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS hr_l14,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS gidp_l14,
            sum(s.walks) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS bb_l14,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_l14,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_l14,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS k_l14,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS sh_l14,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS sf_l14,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS sb_l14,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS cs_l14,
            sum(s.errors) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS e_l14,
            count(*) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS gp_l30,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS ab_l30,
            sum(s.runs) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS r_l30,
            sum(s.hits) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS h_l30,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS rbi_l30,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS d_l30,
            sum(s.triples) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS t_l30,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS hr_l30,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS gidp_l30,
            sum(s.walks) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS bb_l30,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_l30,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_l30,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS k_l30,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS sh_l30,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS sf_l30,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS sb_l30,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS cs_l30,
            sum(s.errors) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS e_l30,
            count(*) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS gp_season,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS ab_season,
            sum(s.runs) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS r_season,
            sum(s.hits) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS h_season,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS rbi_season,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS d_season,
            sum(s.triples) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS t_season,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS hr_season,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS gidp_season,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS bb_season,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS ibb_season,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS hbp_season,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS k_season,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS sh_season,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS sf_season,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS sb_season,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS cs_season,
            sum(s.errors) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS e_season,
            count(*) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS gp_st,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS ab_st,
            sum(s.runs) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS r_st,
            sum(s.hits) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS h_st,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS rbi_st,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS d_st,
            sum(s.triples) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS t_st,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS hr_st,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS gidp_st,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS bb_st,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS ibb_st,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS hbp_st,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS k_st,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS sh_st,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS sf_st,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS sb_st,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS cs_st,
            sum(s.errors) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS e_st,
            count(*) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS gp_s27,
            count(*) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS gp_st27,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS ab_s27,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS ab_st27,
            sum(s.runs) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS r_s27,
            sum(s.runs) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS r_st27,
            sum(s.hits) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS h_s27,
            sum(s.hits) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS h_st27,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS rbi_s27,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS rbi_st27,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS d_s27,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS d_st27,
            sum(s.triples) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS t_s27,
            sum(s.triples) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS t_st27,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS hr_s27,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS hr_st27,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS gidp_s27,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS gidp_st27,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS bb_s27,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS bb_st27,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS ibb_s27,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS ibb_st27,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS hbp_s27,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS hbp_st27,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS k_s27,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS k_st27,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS sh_s27,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS sh_st27,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS sf_s27,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS sf_st27,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS sb_s27,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS sb_st27,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS cs_s27,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS cs_st27,
            sum(s.errors) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS e_s27,
            sum(s.errors) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS e_st27
           FROM (( SELECT batting_stats.name,
                    batting_stats."position",
                    batting_stats.at_bats,
                    batting_stats.runs,
                    batting_stats.hits,
                    batting_stats.rbis,
                    batting_stats.doubles,
                    batting_stats.triples,
                    batting_stats.home_runs,
                    batting_stats.double_plays,
                    batting_stats.walks,
                    batting_stats.ibb,
                    batting_stats.hbp,
                    batting_stats.strikeouts,
                    batting_stats.sacrifice_bunts,
                    batting_stats.sacrifice_flies,
                    batting_stats.stolen_bases,
                    batting_stats.caught_stealing,
                    batting_stats.errors,
                    batting_stats.avg,
                    batting_stats.game_date,
                    batting_stats.is_major,
                    batting_stats.player_id,
                    batting_stats.id,
                    batting_stats.game_uuid,
                    batting_stats.team
                   FROM batting_stats
                  WHERE ((batting_stats.game_date < '2026-12-01'::date) OR (batting_stats.game_date > '2027-01-31'::date))) s
             CROSS JOIN params p_1)
          WHERE ((s.is_major = true) AND (s.game_date <= p_1.today))
          GROUP BY s.player_id, s.name
        ), unpivoted_2026 AS (
         SELECT x.player_id,
            x.name,
            v.time_window,
            v.gp,
            v.ab,
            v.r,
            v.h,
            v.rbi,
            v.d,
            v.t,
            v.hr,
            v.gidp,
            v.bb,
            v.ibb,
            v.hbp,
            v.k,
            v.sh,
            v.sf,
            v.sb,
            v.cs,
            v.errors
           FROM (current_agg x
             CROSS JOIN LATERAL ( VALUES ('Today'::text,x.gp_today,x.ab_today,x.r_today,x.h_today,x.rbi_today,x.d_today,x.t_today,x.hr_today,x.gidp_today,x.bb_today,x.ibb_today,x.hbp_today,x.k_today,x.sh_today,x.sf_today,x.sb_today,x.cs_today,x.e_today), ('Yesterday'::text,x.gp_yest,x.ab_yest,x.r_yest,x.h_yest,x.rbi_yest,x.d_yest,x.t_yest,x.hr_yest,x.gidp_yest,x.bb_yest,x.ibb_yest,x.hbp_yest,x.k_yest,x.sh_yest,x.sf_yest,x.sb_yest,x.cs_yest,x.e_yest), ('Last 7 Days'::text,x.gp_l7,x.ab_l7,x.r_l7,x.h_l7,x.rbi_l7,x.d_l7,x.t_l7,x.hr_l7,x.gidp_l7,x.bb_l7,x.ibb_l7,x.hbp_l7,x.k_l7,x.sh_l7,x.sf_l7,x.sb_l7,x.cs_l7,x.e_l7), ('Last 14 Days'::text,x.gp_l14,x.ab_l14,x.r_l14,x.h_l14,x.rbi_l14,x.d_l14,x.t_l14,x.hr_l14,x.gidp_l14,x.bb_l14,x.ibb_l14,x.hbp_l14,x.k_l14,x.sh_l14,x.sf_l14,x.sb_l14,x.cs_l14,x.e_l14), ('Last 30 Days'::text,x.gp_l30,x.ab_l30,x.r_l30,x.h_l30,x.rbi_l30,x.d_l30,x.t_l30,x.hr_l30,x.gidp_l30,x.bb_l30,x.ibb_l30,x.hbp_l30,x.k_l30,x.sh_l30,x.sf_l30,x.sb_l30,x.cs_l30,x.e_l30), ('2026 Season'::text,x.gp_season,x.ab_season,x.r_season,x.h_season,x.rbi_season,x.d_season,x.t_season,x.hr_season,x.gidp_season,x.bb_season,x.ibb_season,x.hbp_season,x.k_season,x.sh_season,x.sf_season,x.sb_season,x.cs_season,x.e_season), ('2026 Spring Training'::text,x.gp_st,x.ab_st,x.r_st,x.h_st,x.rbi_st,x.d_st,x.t_st,x.hr_st,x.gidp_st,x.bb_st,x.ibb_st,x.hbp_st,x.k_st,x.sh_st,x.sf_st,x.sb_st,x.cs_st,x.e_st), ('2027 Season'::text,x.gp_s27,x.ab_s27,x.r_s27,x.h_s27,x.rbi_s27,x.d_s27,x.t_s27,x.hr_s27,x.gidp_s27,x.bb_s27,x.ibb_s27,x.hbp_s27,x.k_s27,x.sh_s27,x.sf_s27,x.sb_s27,x.cs_s27,x.e_s27), ('2027 Spring Training'::text,x.gp_st27,x.ab_st27,x.r_st27,x.h_st27,x.rbi_st27,x.d_st27,x.t_st27,x.hr_st27,x.gidp_st27,x.bb_st27,x.ibb_st27,x.hbp_st27,x.k_st27,x.sh_st27,x.sf_st27,x.sb_st27,x.cs_st27,x.e_st27)) v(time_window, gp, ab, r, h, rbi, d, t, hr, gidp, bb, ibb, hbp, k, sh, sf, sb, cs, errors))
          WHERE ((v.gp > 0) OR (v.time_window = ANY (ARRAY['Today'::text, '2026 Season'::text, '2026 Spring Training'::text, '2027 Season'::text, '2027 Spring Training'::text])))
        )
 SELECT x.* FROM unpivoted_2026 x
  WHERE x.time_window = ANY (ARRAY['2026 Season'::text, '2026 Spring Training'::text])
 with data;
create index if not exists idx_mv_batting_stats_2026_window on public.mv_batting_stats_2026 (time_window);
revoke all on public.mv_batting_stats_2026 from public, anon, authenticated;

create or replace view public.v_batting_summary as
WITH params AS (
         SELECT ((now() AT TIME ZONE 'Asia/Taipei'::text))::date AS today
        ), current_agg AS (
         SELECT s.player_id,
            s.name,
            count(*) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS gp_today,
            sum(s.at_bats) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS ab_today,
            sum(s.runs) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS r_today,
            sum(s.hits) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS h_today,
            sum(s.rbis) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS rbi_today,
            sum(s.doubles) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS d_today,
            sum(s.triples) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS t_today,
            sum(s.home_runs) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS hr_today,
            sum(s.double_plays) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS gidp_today,
            sum(s.walks) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS bb_today,
            sum(s.ibb) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS ibb_today,
            sum(s.hbp) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS hbp_today,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS k_today,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS sh_today,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS sf_today,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS sb_today,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS cs_today,
            sum(s.errors) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS e_today,
            count(*) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS gp_yest,
            sum(s.at_bats) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS ab_yest,
            sum(s.runs) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS r_yest,
            sum(s.hits) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS h_yest,
            sum(s.rbis) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS rbi_yest,
            sum(s.doubles) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS d_yest,
            sum(s.triples) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS t_yest,
            sum(s.home_runs) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS hr_yest,
            sum(s.double_plays) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS gidp_yest,
            sum(s.walks) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS bb_yest,
            sum(s.ibb) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_yest,
            sum(s.hbp) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_yest,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS k_yest,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS sh_yest,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS sf_yest,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS sb_yest,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS cs_yest,
            sum(s.errors) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS e_yest,
            count(*) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS gp_l7,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS ab_l7,
            sum(s.runs) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS r_l7,
            sum(s.hits) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS h_l7,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS rbi_l7,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS d_l7,
            sum(s.triples) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS t_l7,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS hr_l7,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS gidp_l7,
            sum(s.walks) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS bb_l7,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_l7,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_l7,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS k_l7,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS sh_l7,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS sf_l7,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS sb_l7,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS cs_l7,
            sum(s.errors) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS e_l7,
            count(*) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS gp_l14,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS ab_l14,
            sum(s.runs) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS r_l14,
            sum(s.hits) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS h_l14,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS rbi_l14,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS d_l14,
            sum(s.triples) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS t_l14,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS hr_l14,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS gidp_l14,
            sum(s.walks) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS bb_l14,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_l14,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_l14,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS k_l14,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS sh_l14,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS sf_l14,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS sb_l14,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS cs_l14,
            sum(s.errors) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS e_l14,
            count(*) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS gp_l30,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS ab_l30,
            sum(s.runs) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS r_l30,
            sum(s.hits) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS h_l30,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS rbi_l30,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS d_l30,
            sum(s.triples) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS t_l30,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS hr_l30,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS gidp_l30,
            sum(s.walks) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS bb_l30,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_l30,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_l30,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS k_l30,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS sh_l30,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS sf_l30,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS sb_l30,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS cs_l30,
            sum(s.errors) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS e_l30,
            count(*) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS gp_season,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS ab_season,
            sum(s.runs) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS r_season,
            sum(s.hits) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS h_season,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS rbi_season,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS d_season,
            sum(s.triples) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS t_season,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS hr_season,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS gidp_season,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS bb_season,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS ibb_season,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS hbp_season,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS k_season,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS sh_season,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS sf_season,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS sb_season,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS cs_season,
            sum(s.errors) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS e_season,
            count(*) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS gp_st,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS ab_st,
            sum(s.runs) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS r_st,
            sum(s.hits) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS h_st,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS rbi_st,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS d_st,
            sum(s.triples) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS t_st,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS hr_st,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS gidp_st,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS bb_st,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS ibb_st,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS hbp_st,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS k_st,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS sh_st,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS sf_st,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS sb_st,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS cs_st,
            sum(s.errors) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS e_st,
            count(*) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS gp_s27,
            count(*) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS gp_st27,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS ab_s27,
            sum(s.at_bats) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS ab_st27,
            sum(s.runs) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS r_s27,
            sum(s.runs) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS r_st27,
            sum(s.hits) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS h_s27,
            sum(s.hits) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS h_st27,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS rbi_s27,
            sum(s.rbis) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS rbi_st27,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS d_s27,
            sum(s.doubles) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS d_st27,
            sum(s.triples) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS t_s27,
            sum(s.triples) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS t_st27,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS hr_s27,
            sum(s.home_runs) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS hr_st27,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS gidp_s27,
            sum(s.double_plays) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS gidp_st27,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS bb_s27,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS bb_st27,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS ibb_s27,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS ibb_st27,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS hbp_s27,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS hbp_st27,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS k_s27,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS k_st27,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS sh_s27,
            sum(s.sacrifice_bunts) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS sh_st27,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS sf_s27,
            sum(s.sacrifice_flies) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS sf_st27,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS sb_s27,
            sum(s.stolen_bases) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS sb_st27,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS cs_s27,
            sum(s.caught_stealing) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS cs_st27,
            sum(s.errors) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS e_s27,
            sum(s.errors) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS e_st27
           FROM (( SELECT batting_stats.name,
                    batting_stats."position",
                    batting_stats.at_bats,
                    batting_stats.runs,
                    batting_stats.hits,
                    batting_stats.rbis,
                    batting_stats.doubles,
                    batting_stats.triples,
                    batting_stats.home_runs,
                    batting_stats.double_plays,
                    batting_stats.walks,
                    batting_stats.ibb,
                    batting_stats.hbp,
                    batting_stats.strikeouts,
                    batting_stats.sacrifice_bunts,
                    batting_stats.sacrifice_flies,
                    batting_stats.stolen_bases,
                    batting_stats.caught_stealing,
                    batting_stats.errors,
                    batting_stats.avg,
                    batting_stats.game_date,
                    batting_stats.is_major,
                    batting_stats.player_id,
                    batting_stats.id,
                    batting_stats.game_uuid,
                    batting_stats.team
                   FROM batting_stats
                  WHERE (((batting_stats.game_date < '2026-12-01'::date) OR (batting_stats.game_date > '2027-01-31'::date)) AND (batting_stats.game_date >= LEAST((((now() AT TIME ZONE 'Asia/Taipei'::text))::date - 30), '2027-02-01'::date)))
                UNION ALL
                 SELECT d.name,
                    NULL::text,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::numeric,
                    DATE '1900-01-01',
                    true,
                    d.player_id,
                    NULL::uuid,
                    NULL::uuid,
                    NULL::text
                   FROM ( SELECT DISTINCT ON (batting_stats.player_id, batting_stats.name) batting_stats.player_id, batting_stats.name
                           FROM batting_stats
                          WHERE (((batting_stats.game_date < '2026-12-01'::date) OR (batting_stats.game_date > '2027-01-31'::date)) AND (batting_stats.game_date < LEAST((((now() AT TIME ZONE 'Asia/Taipei'::text))::date - 30), '2027-02-01'::date)) AND (batting_stats.is_major = true))
                          ORDER BY batting_stats.player_id, batting_stats.name) d) s
             CROSS JOIN params p_1)
          WHERE ((s.is_major = true) AND (s.game_date <= p_1.today))
          GROUP BY s.player_id, s.name
        ), unpivoted_2026 AS (
         SELECT x.player_id,
            x.name,
            v.time_window,
            v.gp,
            v.ab,
            v.r,
            v.h,
            v.rbi,
            v.d,
            v.t,
            v.hr,
            v.gidp,
            v.bb,
            v.ibb,
            v.hbp,
            v.k,
            v.sh,
            v.sf,
            v.sb,
            v.cs,
            v.errors
           FROM (current_agg x
             CROSS JOIN LATERAL ( VALUES ('Today'::text,x.gp_today,x.ab_today,x.r_today,x.h_today,x.rbi_today,x.d_today,x.t_today,x.hr_today,x.gidp_today,x.bb_today,x.ibb_today,x.hbp_today,x.k_today,x.sh_today,x.sf_today,x.sb_today,x.cs_today,x.e_today), ('Yesterday'::text,x.gp_yest,x.ab_yest,x.r_yest,x.h_yest,x.rbi_yest,x.d_yest,x.t_yest,x.hr_yest,x.gidp_yest,x.bb_yest,x.ibb_yest,x.hbp_yest,x.k_yest,x.sh_yest,x.sf_yest,x.sb_yest,x.cs_yest,x.e_yest), ('Last 7 Days'::text,x.gp_l7,x.ab_l7,x.r_l7,x.h_l7,x.rbi_l7,x.d_l7,x.t_l7,x.hr_l7,x.gidp_l7,x.bb_l7,x.ibb_l7,x.hbp_l7,x.k_l7,x.sh_l7,x.sf_l7,x.sb_l7,x.cs_l7,x.e_l7), ('Last 14 Days'::text,x.gp_l14,x.ab_l14,x.r_l14,x.h_l14,x.rbi_l14,x.d_l14,x.t_l14,x.hr_l14,x.gidp_l14,x.bb_l14,x.ibb_l14,x.hbp_l14,x.k_l14,x.sh_l14,x.sf_l14,x.sb_l14,x.cs_l14,x.e_l14), ('Last 30 Days'::text,x.gp_l30,x.ab_l30,x.r_l30,x.h_l30,x.rbi_l30,x.d_l30,x.t_l30,x.hr_l30,x.gidp_l30,x.bb_l30,x.ibb_l30,x.hbp_l30,x.k_l30,x.sh_l30,x.sf_l30,x.sb_l30,x.cs_l30,x.e_l30), ('2026 Season'::text,x.gp_season,x.ab_season,x.r_season,x.h_season,x.rbi_season,x.d_season,x.t_season,x.hr_season,x.gidp_season,x.bb_season,x.ibb_season,x.hbp_season,x.k_season,x.sh_season,x.sf_season,x.sb_season,x.cs_season,x.e_season), ('2026 Spring Training'::text,x.gp_st,x.ab_st,x.r_st,x.h_st,x.rbi_st,x.d_st,x.t_st,x.hr_st,x.gidp_st,x.bb_st,x.ibb_st,x.hbp_st,x.k_st,x.sh_st,x.sf_st,x.sb_st,x.cs_st,x.e_st), ('2027 Season'::text,x.gp_s27,x.ab_s27,x.r_s27,x.h_s27,x.rbi_s27,x.d_s27,x.t_s27,x.hr_s27,x.gidp_s27,x.bb_s27,x.ibb_s27,x.hbp_s27,x.k_s27,x.sh_s27,x.sf_s27,x.sb_s27,x.cs_s27,x.e_s27), ('2027 Spring Training'::text,x.gp_st27,x.ab_st27,x.r_st27,x.h_st27,x.rbi_st27,x.d_st27,x.t_st27,x.hr_st27,x.gidp_st27,x.bb_st27,x.ibb_st27,x.hbp_st27,x.k_st27,x.sh_st27,x.sf_st27,x.sb_st27,x.cs_st27,x.e_st27)) v(time_window, gp, ab, r, h, rbi, d, t, hr, gidp, bb, ibb, hbp, k, sh, sf, sb, cs, errors))
          WHERE (((v.gp > 0) OR (v.time_window = ANY (ARRAY['Today'::text, '2026 Season'::text, '2026 Spring Training'::text, '2027 Season'::text, '2027 Spring Training'::text]))) AND (v.time_window <> ALL (ARRAY['2026 Season'::text, '2026 Spring Training'::text])))
        ), combined_data AS (
         SELECT mv_batting_stats_2025.player_id,
            mv_batting_stats_2025.name,
            mv_batting_stats_2025.time_window,
            mv_batting_stats_2025.gp,
            mv_batting_stats_2025.ab,
            mv_batting_stats_2025.r,
            mv_batting_stats_2025.h,
            mv_batting_stats_2025.rbi,
            mv_batting_stats_2025.d,
            mv_batting_stats_2025.t,
            mv_batting_stats_2025.hr,
            mv_batting_stats_2025.gidp,
            mv_batting_stats_2025.bb,
            mv_batting_stats_2025.ibb,
            mv_batting_stats_2025.hbp,
            mv_batting_stats_2025.k,
            mv_batting_stats_2025.sh,
            mv_batting_stats_2025.sf,
            mv_batting_stats_2025.sb,
            mv_batting_stats_2025.cs,
            mv_batting_stats_2025.errors
           FROM mv_batting_stats_2025
        UNION ALL
         SELECT unpivoted_2026.player_id,
            unpivoted_2026.name,
            unpivoted_2026.time_window,
            unpivoted_2026.gp,
            unpivoted_2026.ab,
            unpivoted_2026.r,
            unpivoted_2026.h,
            unpivoted_2026.rbi,
            unpivoted_2026.d,
            unpivoted_2026.t,
            unpivoted_2026.hr,
            unpivoted_2026.gidp,
            unpivoted_2026.bb,
            unpivoted_2026.ibb,
            unpivoted_2026.hbp,
            unpivoted_2026.k,
            unpivoted_2026.sh,
            unpivoted_2026.sf,
            unpivoted_2026.sb,
            unpivoted_2026.cs,
            unpivoted_2026.errors
           FROM unpivoted_2026
        UNION ALL
         SELECT mv_batting_stats_2026.player_id,
            mv_batting_stats_2026.name,
            mv_batting_stats_2026.time_window,
            mv_batting_stats_2026.gp,
            mv_batting_stats_2026.ab,
            mv_batting_stats_2026.r,
            mv_batting_stats_2026.h,
            mv_batting_stats_2026.rbi,
            mv_batting_stats_2026.d,
            mv_batting_stats_2026.t,
            mv_batting_stats_2026.hr,
            mv_batting_stats_2026.gidp,
            mv_batting_stats_2026.bb,
            mv_batting_stats_2026.ibb,
            mv_batting_stats_2026.hbp,
            mv_batting_stats_2026.k,
            mv_batting_stats_2026.sh,
            mv_batting_stats_2026.sf,
            mv_batting_stats_2026.sb,
            mv_batting_stats_2026.cs,
            mv_batting_stats_2026.errors
           FROM mv_batting_stats_2026
        ), final_calc AS (
         SELECT c.player_id,
            c.name,
            c.time_window,
            c.gp,
            c.ab,
            c.r,
            c.h,
            c.rbi,
            c.d,
            c.t,
            c.hr,
            c.gidp,
            c.bb,
            c.ibb,
            c.hbp,
            c.k,
            c.sh,
            c.sf,
            c.sb,
            c.cs,
            c.errors,
            (((COALESCE(c.h, (0)::bigint) - COALESCE(c.d, (0)::bigint)) - COALESCE(c.t, (0)::bigint)) - COALESCE(c.hr, (0)::bigint)) AS singles,
            ((COALESCE(c.d, (0)::bigint) + COALESCE(c.t, (0)::bigint)) + COALESCE(c.hr, (0)::bigint)) AS xbh,
            (((COALESCE(c.h, (0)::bigint) + COALESCE(c.d, (0)::bigint)) + (COALESCE(c.t, (0)::bigint) * 2)) + (COALESCE(c.hr, (0)::bigint) * 3)) AS tb,
            ((((COALESCE(c.ab, (0)::bigint) + COALESCE(c.bb, (0)::bigint)) + COALESCE(c.hbp, (0)::bigint)) + COALESCE(c.sf, (0)::bigint)) + COALESCE(c.sh, (0)::bigint)) AS pa,
                CASE
                    WHEN (COALESCE(c.ab, (0)::bigint) = 0) THEN 0.000
                    ELSE round(((c.h)::numeric / (c.ab)::numeric), 3)
                END AS avg,
                CASE
                    WHEN ((((COALESCE(c.ab, (0)::bigint) + COALESCE(c.bb, (0)::bigint)) + COALESCE(c.hbp, (0)::bigint)) + COALESCE(c.sf, (0)::bigint)) = 0) THEN 0.000
                    ELSE round(((((COALESCE(c.h, (0)::bigint) + COALESCE(c.bb, (0)::bigint)) + COALESCE(c.hbp, (0)::bigint)))::numeric / ((((COALESCE(c.ab, (0)::bigint) + COALESCE(c.bb, (0)::bigint)) + COALESCE(c.hbp, (0)::bigint)) + COALESCE(c.sf, (0)::bigint)))::numeric), 3)
                END AS obp,
                CASE
                    WHEN (COALESCE(c.ab, (0)::bigint) = 0) THEN 0.000
                    ELSE round((((((COALESCE(c.h, (0)::bigint) + COALESCE(c.d, (0)::bigint)) + (COALESCE(c.t, (0)::bigint) * 2)) + (COALESCE(c.hr, (0)::bigint) * 3)))::numeric / (c.ab)::numeric), 3)
                END AS slg
           FROM combined_data c
        )
 SELECT f.player_id,
    p.name AS player_name,
    f.time_window,
    f.r,
    f.hr,
    f.rbi,
    f.sb,
    f.cs,
    f.k,
    f.avg,
    f.singles AS "1b",
    f.d AS "2b",
    f.t AS "3b",
    f.ab,
    f.bb,
    0 AS cyc,
    f.gidp,
    f.gp,
    f.h,
    f.hbp,
    f.obp,
    (f.obp + f.slg) AS ops,
    f.pa,
    f.sf,
    f.sh,
    f.slg,
    f.tb,
    f.xbh
   FROM (final_calc f
     JOIN player_list p ON ((f.player_id = p.player_id)))
  WHERE (p.batter_or_pitcher = 'batter'::text)
  ORDER BY
        CASE f.time_window
            WHEN 'Today'::text THEN 1
            WHEN 'Yesterday'::text THEN 2
            WHEN 'Last 7 Days'::text THEN 3
            WHEN 'Last 14 Days'::text THEN 4
            WHEN 'Last 30 Days'::text THEN 5
            WHEN '2026 Season'::text THEN 6
            WHEN '2026 Spring Training'::text THEN 7
            WHEN '2025 Season'::text THEN 8
            ELSE 99
        END, f.player_id;

create materialized view if not exists public.mv_pitching_stats_2026 as
WITH params AS (
         SELECT ((now() AT TIME ZONE 'Asia/Taipei'::text))::date AS today
        ), raw_2026_calc AS (
         SELECT p_1.player_id,
            p_1.name,
            p_1.game_date,
            p_1.is_major,
            p_1.innings_pitched,
            p_1.batters_faced,
            p_1.pitches_thrown,
            p_1.strikes_thrown,
            p_1.hits_allowed,
            p_1.home_runs_allowed,
            p_1.walks,
            p_1.ibb,
            p_1.hbp,
            p_1.strikeouts,
            p_1.runs_allowed,
            p_1.earned_runs,
            ((floor(p_1.innings_pitched) * (3)::numeric) + ((((p_1.innings_pitched * (10)::numeric))::integer % 10))::numeric) AS outs,
                CASE
                    WHEN (p_1.record ~ '\yW\y'::text) THEN 1
                    ELSE 0
                END AS w_flag,
                CASE
                    WHEN (p_1.record ~ '\yL\y'::text) THEN 1
                    ELSE 0
                END AS l_flag,
                CASE
                    WHEN (p_1.record ~ '\ySV\y'::text) THEN 1
                    ELSE 0
                END AS sv_flag,
                CASE
                    WHEN (p_1.record ~ '\yHLD\y'::text) THEN 1
                    ELSE 0
                END AS hld_flag,
                CASE
                    WHEN (p_1."position" ~~ '%SP%'::text) THEN 1
                    ELSE 0
                END AS gs_flag,
                CASE
                    WHEN (p_1."position" ~~ '%RP%'::text) THEN 1
                    ELSE 0
                END AS rapp_flag,
                CASE
                    WHEN ((p_1."position" ~~ '%SP%'::text) AND (p_1.innings_pitched >= (6)::numeric) AND (p_1.earned_runs <= 3)) THEN 1
                    ELSE 0
                END AS qs_flag,
                CASE
                    WHEN (p_1.complete_game = 1) THEN 1
                    ELSE 0
                END AS cg_flag,
                CASE
                    WHEN ((p_1.complete_game = 1) AND (p_1.runs_allowed = 0)) THEN 1
                    ELSE 0
                END AS sho_flag,
                CASE
                    WHEN ((p_1.complete_game = 1) AND (p_1.hits_allowed = 0)) THEN 1
                    ELSE 0
                END AS nh_flag,
                CASE
                    WHEN ((p_1.complete_game = 1) AND (p_1.hits_allowed = 0) AND (p_1.walks = 0) AND (p_1.hbp = 0)) THEN 1
                    ELSE 0
                END AS pg_flag
           FROM ( SELECT pitching_stats.name,
                    pitching_stats.innings_pitched,
                    pitching_stats.batters_faced,
                    pitching_stats.pitches_thrown,
                    pitching_stats.strikes_thrown,
                    pitching_stats.hits_allowed,
                    pitching_stats.home_runs_allowed,
                    pitching_stats.walks,
                    pitching_stats.ibb,
                    pitching_stats.hbp,
                    pitching_stats.strikeouts,
                    pitching_stats.wild_pitches,
                    pitching_stats.balks,
                    pitching_stats.runs_allowed,
                    pitching_stats.earned_runs,
                    pitching_stats.errors,
                    pitching_stats.era,
                    pitching_stats.whip,
                    pitching_stats.game_date,
                    pitching_stats.is_major,
                    pitching_stats.record,
                    pitching_stats."position",
                    pitching_stats.player_id,
                    pitching_stats.id,
                    pitching_stats.complete_game,
                    pitching_stats.game_uuid,
                    pitching_stats.team
                   FROM pitching_stats
                  WHERE ((pitching_stats.game_date < '2026-12-01'::date) OR (pitching_stats.game_date > '2027-01-31'::date))) p_1
          WHERE (p_1.is_major = true)
        ), current_agg AS (
         SELECT s.player_id,
            s.name,
            count(*) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS app_today,
            sum(s.outs) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS outs_today,
            sum(s.w_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS w_today,
            sum(s.l_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS l_today,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS sv_today,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS hld_today,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS k_today,
            sum(s.walks) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS bb_today,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS h_today,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS er_today,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS ra_today,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS hr_today,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS tbf_today,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS pc_today,
            sum(s.hbp) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS hbp_today,
            sum(s.ibb) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS ibb_today,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS cg_today,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS gs_today,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS rapp_today,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS qs_today,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS sho_today,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS nh_today,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS pg_today,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS rw_today,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS rl_today,
            count(*) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS app_yest,
            sum(s.outs) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS outs_yest,
            sum(s.w_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS w_yest,
            sum(s.l_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS l_yest,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS sv_yest,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS hld_yest,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS k_yest,
            sum(s.walks) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS bb_yest,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS h_yest,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS er_yest,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS ra_yest,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS hr_yest,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS tbf_yest,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS pc_yest,
            sum(s.hbp) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_yest,
            sum(s.ibb) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_yest,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS cg_yest,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS gs_yest,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS rapp_yest,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS qs_yest,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS sho_yest,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS nh_yest,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS pg_yest,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS rw_yest,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS rl_yest,
            count(*) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS app_l7,
            sum(s.outs) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS outs_l7,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS w_l7,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS l_l7,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS sv_l7,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS hld_l7,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS k_l7,
            sum(s.walks) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS bb_l7,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS h_l7,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS er_l7,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS ra_l7,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS hr_l7,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS tbf_l7,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS pc_l7,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_l7,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_l7,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS cg_l7,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS gs_l7,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS rapp_l7,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS qs_l7,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS sho_l7,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS nh_l7,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS pg_l7,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS rw_l7,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS rl_l7,
            count(*) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS app_l14,
            sum(s.outs) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS outs_l14,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS w_l14,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS l_l14,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS sv_l14,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS hld_l14,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS k_l14,
            sum(s.walks) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS bb_l14,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS h_l14,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS er_l14,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS ra_l14,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS hr_l14,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS tbf_l14,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS pc_l14,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_l14,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_l14,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS cg_l14,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS gs_l14,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS rapp_l14,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS qs_l14,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS sho_l14,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS nh_l14,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS pg_l14,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS rw_l14,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS rl_l14,
            count(*) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS app_l30,
            sum(s.outs) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS outs_l30,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS w_l30,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS l_l30,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS sv_l30,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS hld_l30,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS k_l30,
            sum(s.walks) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS bb_l30,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS h_l30,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS er_l30,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS ra_l30,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS hr_l30,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS tbf_l30,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS pc_l30,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_l30,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_l30,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS cg_l30,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS gs_l30,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS rapp_l30,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS qs_l30,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS sho_l30,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS nh_l30,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS pg_l30,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS rw_l30,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS rl_l30,
            count(*) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS app_season,
            sum(s.outs) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS outs_season,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS w_season,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS l_season,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS sv_season,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS hld_season,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS k_season,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS bb_season,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS h_season,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS er_season,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS ra_season,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS hr_season,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS tbf_season,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS pc_season,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS hbp_season,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS ibb_season,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS cg_season,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS gs_season,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS rapp_season,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS qs_season,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS sho_season,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS nh_season,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS pg_season,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS rw_season,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS rl_season,
            count(*) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS app_st,
            sum(s.outs) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS outs_st,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS w_st,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS l_st,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS sv_st,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS hld_st,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS k_st,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS bb_st,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS h_st,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS er_st,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS ra_st,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS hr_st,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS tbf_st,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS pc_st,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS hbp_st,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS ibb_st,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS cg_st,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS gs_st,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS rapp_st,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS qs_st,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS sho_st,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS nh_st,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS pg_st,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS rw_st,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS rl_st,
            count(*) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS app_s27,
            count(*) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS app_st27,
            sum(s.outs) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS outs_s27,
            sum(s.outs) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS outs_st27,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS w_s27,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS w_st27,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS l_s27,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS l_st27,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS sv_s27,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS sv_st27,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS hld_s27,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS hld_st27,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS k_s27,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS k_st27,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS bb_s27,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS bb_st27,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS h_s27,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS h_st27,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS er_s27,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS er_st27,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS ra_s27,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS ra_st27,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS hr_s27,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS hr_st27,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS tbf_s27,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS tbf_st27,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS pc_s27,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS pc_st27,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS hbp_s27,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS hbp_st27,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS ibb_s27,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS ibb_st27,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS cg_s27,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS cg_st27,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS gs_s27,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS gs_st27,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS rapp_s27,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS rapp_st27,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS qs_s27,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS qs_st27,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS sho_s27,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS sho_st27,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS nh_s27,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS nh_st27,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS pg_s27,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS pg_st27,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS rw_s27,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS rw_st27,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS rl_s27,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS rl_st27
           FROM (raw_2026_calc s
             CROSS JOIN params p_1)
          WHERE (s.game_date <= p_1.today)
          GROUP BY s.player_id, s.name
        ), unpivoted_2026 AS (
         SELECT x.player_id,
            x.name,
            v.time_window,
            v.app,
            v.total_outs,
            v.w,
            v.l,
            v.sv,
            v.hld,
            v.k,
            v.bb,
            v.h,
            v.ra,
            v.er,
            v.hr,
            v.hbp,
            v.ibb,
            v.tbf,
            v.pc,
            v.cg,
            v.gs,
            v.rapp,
            v.qs,
            v.sho,
            v.nh,
            v.pg,
            v.rw,
            v.rl
           FROM (current_agg x
             CROSS JOIN LATERAL ( VALUES ('Today'::text,x.app_today,x.outs_today,x.w_today,x.l_today,x.sv_today,x.hld_today,x.k_today,x.bb_today,x.h_today,x.ra_today,x.er_today,x.hr_today,x.hbp_today,x.ibb_today,x.tbf_today,x.pc_today,x.cg_today,x.gs_today,x.rapp_today,x.qs_today,x.sho_today,x.nh_today,x.pg_today,x.rw_today,x.rl_today), ('Yesterday'::text,x.app_yest,x.outs_yest,x.w_yest,x.l_yest,x.sv_yest,x.hld_yest,x.k_yest,x.bb_yest,x.h_yest,x.ra_yest,x.er_yest,x.hr_yest,x.hbp_yest,x.ibb_yest,x.tbf_yest,x.pc_yest,x.cg_yest,x.gs_yest,x.rapp_yest,x.qs_yest,x.sho_yest,x.nh_yest,x.pg_yest,x.rw_yest,x.rl_yest), ('Last 7 Days'::text,x.app_l7,x.outs_l7,x.w_l7,x.l_l7,x.sv_l7,x.hld_l7,x.k_l7,x.bb_l7,x.h_l7,x.ra_l7,x.er_l7,x.hr_l7,x.hbp_l7,x.ibb_l7,x.tbf_l7,x.pc_l7,x.cg_l7,x.gs_l7,x.rapp_l7,x.qs_l7,x.sho_l7,x.nh_l7,x.pg_l7,x.rw_l7,x.rl_l7), ('Last 14 Days'::text,x.app_l14,x.outs_l14,x.w_l14,x.l_l14,x.sv_l14,x.hld_l14,x.k_l14,x.bb_l14,x.h_l14,x.ra_l14,x.er_l14,x.hr_l14,x.hbp_l14,x.ibb_l14,x.tbf_l14,x.pc_l14,x.cg_l14,x.gs_l14,x.rapp_l14,x.qs_l14,x.sho_l14,x.nh_l14,x.pg_l14,x.rw_l14,x.rl_l14), ('Last 30 Days'::text,x.app_l30,x.outs_l30,x.w_l30,x.l_l30,x.sv_l30,x.hld_l30,x.k_l30,x.bb_l30,x.h_l30,x.ra_l30,x.er_l30,x.hr_l30,x.hbp_l30,x.ibb_l30,x.tbf_l30,x.pc_l30,x.cg_l30,x.gs_l30,x.rapp_l30,x.qs_l30,x.sho_l30,x.nh_l30,x.pg_l30,x.rw_l30,x.rl_l30), ('2026 Season'::text,x.app_season,x.outs_season,x.w_season,x.l_season,x.sv_season,x.hld_season,x.k_season,x.bb_season,x.h_season,x.ra_season,x.er_season,x.hr_season,x.hbp_season,x.ibb_season,x.tbf_season,x.pc_season,x.cg_season,x.gs_season,x.rapp_season,x.qs_season,x.sho_season,x.nh_season,x.pg_season,x.rw_season,x.rl_season), ('2026 Spring Training'::text,x.app_st,x.outs_st,x.w_st,x.l_st,x.sv_st,x.hld_st,x.k_st,x.bb_st,x.h_st,x.ra_st,x.er_st,x.hr_st,x.hbp_st,x.ibb_st,x.tbf_st,x.pc_st,x.cg_st,x.gs_st,x.rapp_st,x.qs_st,x.sho_st,x.nh_st,x.pg_st,x.rw_st,x.rl_st), ('2027 Season'::text,x.app_s27,x.outs_s27,x.w_s27,x.l_s27,x.sv_s27,x.hld_s27,x.k_s27,x.bb_s27,x.h_s27,x.ra_s27,x.er_s27,x.hr_s27,x.hbp_s27,x.ibb_s27,x.tbf_s27,x.pc_s27,x.cg_s27,x.gs_s27,x.rapp_s27,x.qs_s27,x.sho_s27,x.nh_s27,x.pg_s27,x.rw_s27,x.rl_s27), ('2027 Spring Training'::text,x.app_st27,x.outs_st27,x.w_st27,x.l_st27,x.sv_st27,x.hld_st27,x.k_st27,x.bb_st27,x.h_st27,x.ra_st27,x.er_st27,x.hr_st27,x.hbp_st27,x.ibb_st27,x.tbf_st27,x.pc_st27,x.cg_st27,x.gs_st27,x.rapp_st27,x.qs_st27,x.sho_st27,x.nh_st27,x.pg_st27,x.rw_st27,x.rl_st27)) v(time_window, app, total_outs, w, l, sv, hld, k, bb, h, ra, er, hr, hbp, ibb, tbf, pc, cg, gs, rapp, qs, sho, nh, pg, rw, rl))
          WHERE ((v.app > 0) OR (v.time_window = ANY (ARRAY['Today'::text, '2026 Season'::text, '2026 Spring Training'::text, '2027 Season'::text, '2027 Spring Training'::text])))
        )
 SELECT x.* FROM unpivoted_2026 x
  WHERE x.time_window = ANY (ARRAY['2026 Season'::text, '2026 Spring Training'::text])
 with data;
create index if not exists idx_mv_pitching_stats_2026_window on public.mv_pitching_stats_2026 (time_window);
revoke all on public.mv_pitching_stats_2026 from public, anon, authenticated;

create or replace view public.v_pitching_summary as
WITH params AS (
         SELECT ((now() AT TIME ZONE 'Asia/Taipei'::text))::date AS today
        ), raw_2026_calc AS (
         SELECT p_1.player_id,
            p_1.name,
            p_1.game_date,
            p_1.is_major,
            p_1.innings_pitched,
            p_1.batters_faced,
            p_1.pitches_thrown,
            p_1.strikes_thrown,
            p_1.hits_allowed,
            p_1.home_runs_allowed,
            p_1.walks,
            p_1.ibb,
            p_1.hbp,
            p_1.strikeouts,
            p_1.runs_allowed,
            p_1.earned_runs,
            ((floor(p_1.innings_pitched) * (3)::numeric) + ((((p_1.innings_pitched * (10)::numeric))::integer % 10))::numeric) AS outs,
                CASE
                    WHEN (p_1.record ~ '\yW\y'::text) THEN 1
                    ELSE 0
                END AS w_flag,
                CASE
                    WHEN (p_1.record ~ '\yL\y'::text) THEN 1
                    ELSE 0
                END AS l_flag,
                CASE
                    WHEN (p_1.record ~ '\ySV\y'::text) THEN 1
                    ELSE 0
                END AS sv_flag,
                CASE
                    WHEN (p_1.record ~ '\yHLD\y'::text) THEN 1
                    ELSE 0
                END AS hld_flag,
                CASE
                    WHEN (p_1."position" ~~ '%SP%'::text) THEN 1
                    ELSE 0
                END AS gs_flag,
                CASE
                    WHEN (p_1."position" ~~ '%RP%'::text) THEN 1
                    ELSE 0
                END AS rapp_flag,
                CASE
                    WHEN ((p_1."position" ~~ '%SP%'::text) AND (p_1.innings_pitched >= (6)::numeric) AND (p_1.earned_runs <= 3)) THEN 1
                    ELSE 0
                END AS qs_flag,
                CASE
                    WHEN (p_1.complete_game = 1) THEN 1
                    ELSE 0
                END AS cg_flag,
                CASE
                    WHEN ((p_1.complete_game = 1) AND (p_1.runs_allowed = 0)) THEN 1
                    ELSE 0
                END AS sho_flag,
                CASE
                    WHEN ((p_1.complete_game = 1) AND (p_1.hits_allowed = 0)) THEN 1
                    ELSE 0
                END AS nh_flag,
                CASE
                    WHEN ((p_1.complete_game = 1) AND (p_1.hits_allowed = 0) AND (p_1.walks = 0) AND (p_1.hbp = 0)) THEN 1
                    ELSE 0
                END AS pg_flag
           FROM ( SELECT pitching_stats.name,
                    pitching_stats.innings_pitched,
                    pitching_stats.batters_faced,
                    pitching_stats.pitches_thrown,
                    pitching_stats.strikes_thrown,
                    pitching_stats.hits_allowed,
                    pitching_stats.home_runs_allowed,
                    pitching_stats.walks,
                    pitching_stats.ibb,
                    pitching_stats.hbp,
                    pitching_stats.strikeouts,
                    pitching_stats.wild_pitches,
                    pitching_stats.balks,
                    pitching_stats.runs_allowed,
                    pitching_stats.earned_runs,
                    pitching_stats.errors,
                    pitching_stats.era,
                    pitching_stats.whip,
                    pitching_stats.game_date,
                    pitching_stats.is_major,
                    pitching_stats.record,
                    pitching_stats."position",
                    pitching_stats.player_id,
                    pitching_stats.id,
                    pitching_stats.complete_game,
                    pitching_stats.game_uuid,
                    pitching_stats.team
                   FROM pitching_stats
                  WHERE (((pitching_stats.game_date < '2026-12-01'::date) OR (pitching_stats.game_date > '2027-01-31'::date)) AND (pitching_stats.game_date >= LEAST((((now() AT TIME ZONE 'Asia/Taipei'::text))::date - 30), '2027-02-01'::date)))
                UNION ALL
                 SELECT d.name,
                    NULL::numeric,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::integer,
                    NULL::numeric,
                    NULL::numeric,
                    DATE '1900-01-01',
                    true,
                    NULL::text,
                    NULL::text,
                    d.player_id,
                    NULL::uuid,
                    NULL::integer,
                    NULL::uuid,
                    NULL::text
                   FROM ( SELECT DISTINCT ON (pitching_stats.player_id, pitching_stats.name) pitching_stats.player_id, pitching_stats.name
                           FROM pitching_stats
                          WHERE (((pitching_stats.game_date < '2026-12-01'::date) OR (pitching_stats.game_date > '2027-01-31'::date)) AND (pitching_stats.game_date < LEAST((((now() AT TIME ZONE 'Asia/Taipei'::text))::date - 30), '2027-02-01'::date)) AND (pitching_stats.is_major = true))
                          ORDER BY pitching_stats.player_id, pitching_stats.name) d) p_1
          WHERE (p_1.is_major = true)
        ), current_agg AS (
         SELECT s.player_id,
            s.name,
            count(*) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS app_today,
            sum(s.outs) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS outs_today,
            sum(s.w_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS w_today,
            sum(s.l_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS l_today,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS sv_today,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS hld_today,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS k_today,
            sum(s.walks) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS bb_today,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS h_today,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS er_today,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS ra_today,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS hr_today,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS tbf_today,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS pc_today,
            sum(s.hbp) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS hbp_today,
            sum(s.ibb) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS ibb_today,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS cg_today,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS gs_today,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS rapp_today,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS qs_today,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS sho_today,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS nh_today,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS pg_today,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS rw_today,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date = p_1.today) AND (s.game_date >= '2026-03-28'::date))) AS rl_today,
            count(*) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS app_yest,
            sum(s.outs) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS outs_yest,
            sum(s.w_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS w_yest,
            sum(s.l_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS l_yest,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS sv_yest,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS hld_yest,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS k_yest,
            sum(s.walks) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS bb_yest,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS h_yest,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS er_yest,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS ra_yest,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS hr_yest,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS tbf_yest,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS pc_yest,
            sum(s.hbp) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_yest,
            sum(s.ibb) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_yest,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS cg_yest,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS gs_yest,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS rapp_yest,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS qs_yest,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS sho_yest,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS nh_yest,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS pg_yest,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS rw_yest,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date = (p_1.today - 1)) AND (s.game_date >= '2026-03-28'::date))) AS rl_yest,
            count(*) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS app_l7,
            sum(s.outs) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS outs_l7,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS w_l7,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS l_l7,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS sv_l7,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS hld_l7,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS k_l7,
            sum(s.walks) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS bb_l7,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS h_l7,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS er_l7,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS ra_l7,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS hr_l7,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS tbf_l7,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS pc_l7,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_l7,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_l7,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS cg_l7,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS gs_l7,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS rapp_l7,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS qs_l7,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS sho_l7,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS nh_l7,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS pg_l7,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS rw_l7,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= (p_1.today - 7)) AND (s.game_date >= '2026-03-28'::date))) AS rl_l7,
            count(*) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS app_l14,
            sum(s.outs) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS outs_l14,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS w_l14,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS l_l14,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS sv_l14,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS hld_l14,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS k_l14,
            sum(s.walks) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS bb_l14,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS h_l14,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS er_l14,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS ra_l14,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS hr_l14,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS tbf_l14,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS pc_l14,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_l14,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_l14,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS cg_l14,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS gs_l14,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS rapp_l14,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS qs_l14,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS sho_l14,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS nh_l14,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS pg_l14,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS rw_l14,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= (p_1.today - 14)) AND (s.game_date >= '2026-03-28'::date))) AS rl_l14,
            count(*) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS app_l30,
            sum(s.outs) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS outs_l30,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS w_l30,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS l_l30,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS sv_l30,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS hld_l30,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS k_l30,
            sum(s.walks) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS bb_l30,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS h_l30,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS er_l30,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS ra_l30,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS hr_l30,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS tbf_l30,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS pc_l30,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS hbp_l30,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS ibb_l30,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS cg_l30,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS gs_l30,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS rapp_l30,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS qs_l30,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS sho_l30,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS nh_l30,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS pg_l30,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS rw_l30,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= (p_1.today - 30)) AND (s.game_date >= '2026-03-28'::date))) AS rl_l30,
            count(*) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS app_season,
            sum(s.outs) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS outs_season,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS w_season,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS l_season,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS sv_season,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS hld_season,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS k_season,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS bb_season,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS h_season,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS er_season,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS ra_season,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS hr_season,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS tbf_season,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS pc_season,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS hbp_season,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS ibb_season,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS cg_season,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS gs_season,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS rapp_season,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS qs_season,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS sho_season,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS nh_season,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS pg_season,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS rw_season,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2026-03-28'::date) AND (s.game_date <= '2026-11-30'::date))) AS rl_season,
            count(*) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS app_st,
            sum(s.outs) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS outs_st,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS w_st,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS l_st,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS sv_st,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS hld_st,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS k_st,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS bb_st,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS h_st,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS er_st,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS ra_st,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS hr_st,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS tbf_st,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS pc_st,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS hbp_st,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS ibb_st,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS cg_st,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS gs_st,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS rapp_st,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS qs_st,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS sho_st,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS nh_st,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS pg_st,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS rw_st,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2026-03-09'::date) AND (s.game_date <= '2026-03-25'::date))) AS rl_st,
            count(*) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS app_s27,
            count(*) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS app_st27,
            sum(s.outs) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS outs_s27,
            sum(s.outs) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS outs_st27,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS w_s27,
            sum(s.w_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS w_st27,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS l_s27,
            sum(s.l_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS l_st27,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS sv_s27,
            sum(s.sv_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS sv_st27,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS hld_s27,
            sum(s.hld_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS hld_st27,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS k_s27,
            sum(s.strikeouts) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS k_st27,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS bb_s27,
            sum(s.walks) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS bb_st27,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS h_s27,
            sum(s.hits_allowed) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS h_st27,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS er_s27,
            sum(s.earned_runs) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS er_st27,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS ra_s27,
            sum(s.runs_allowed) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS ra_st27,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS hr_s27,
            sum(s.home_runs_allowed) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS hr_st27,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS tbf_s27,
            sum(s.batters_faced) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS tbf_st27,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS pc_s27,
            sum(s.pitches_thrown) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS pc_st27,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS hbp_s27,
            sum(s.hbp) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS hbp_st27,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS ibb_s27,
            sum(s.ibb) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS ibb_st27,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS cg_s27,
            sum(s.cg_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS cg_st27,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS gs_s27,
            sum(s.gs_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS gs_st27,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS rapp_s27,
            sum(s.rapp_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS rapp_st27,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS qs_s27,
            sum(s.qs_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS qs_st27,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS sho_s27,
            sum(s.sho_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS sho_st27,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS nh_s27,
            sum(s.nh_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS nh_st27,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS pg_s27,
            sum(s.pg_flag) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS pg_st27,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS rw_s27,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.w_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS rw_st27,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2026-12-01'::date) AND (NOT ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))))) AS rl_s27,
            sum(
                CASE
                    WHEN (s.rapp_flag = 1) THEN s.l_flag
                    ELSE 0
                END) FILTER (WHERE ((s.game_date >= '2027-02-15'::date) AND (s.game_date <= '2027-03-25'::date))) AS rl_st27
           FROM (raw_2026_calc s
             CROSS JOIN params p_1)
          WHERE (s.game_date <= p_1.today)
          GROUP BY s.player_id, s.name
        ), unpivoted_2026 AS (
         SELECT x.player_id,
            x.name,
            v.time_window,
            v.app,
            v.total_outs,
            v.w,
            v.l,
            v.sv,
            v.hld,
            v.k,
            v.bb,
            v.h,
            v.ra,
            v.er,
            v.hr,
            v.hbp,
            v.ibb,
            v.tbf,
            v.pc,
            v.cg,
            v.gs,
            v.rapp,
            v.qs,
            v.sho,
            v.nh,
            v.pg,
            v.rw,
            v.rl
           FROM (current_agg x
             CROSS JOIN LATERAL ( VALUES ('Today'::text,x.app_today,x.outs_today,x.w_today,x.l_today,x.sv_today,x.hld_today,x.k_today,x.bb_today,x.h_today,x.ra_today,x.er_today,x.hr_today,x.hbp_today,x.ibb_today,x.tbf_today,x.pc_today,x.cg_today,x.gs_today,x.rapp_today,x.qs_today,x.sho_today,x.nh_today,x.pg_today,x.rw_today,x.rl_today), ('Yesterday'::text,x.app_yest,x.outs_yest,x.w_yest,x.l_yest,x.sv_yest,x.hld_yest,x.k_yest,x.bb_yest,x.h_yest,x.ra_yest,x.er_yest,x.hr_yest,x.hbp_yest,x.ibb_yest,x.tbf_yest,x.pc_yest,x.cg_yest,x.gs_yest,x.rapp_yest,x.qs_yest,x.sho_yest,x.nh_yest,x.pg_yest,x.rw_yest,x.rl_yest), ('Last 7 Days'::text,x.app_l7,x.outs_l7,x.w_l7,x.l_l7,x.sv_l7,x.hld_l7,x.k_l7,x.bb_l7,x.h_l7,x.ra_l7,x.er_l7,x.hr_l7,x.hbp_l7,x.ibb_l7,x.tbf_l7,x.pc_l7,x.cg_l7,x.gs_l7,x.rapp_l7,x.qs_l7,x.sho_l7,x.nh_l7,x.pg_l7,x.rw_l7,x.rl_l7), ('Last 14 Days'::text,x.app_l14,x.outs_l14,x.w_l14,x.l_l14,x.sv_l14,x.hld_l14,x.k_l14,x.bb_l14,x.h_l14,x.ra_l14,x.er_l14,x.hr_l14,x.hbp_l14,x.ibb_l14,x.tbf_l14,x.pc_l14,x.cg_l14,x.gs_l14,x.rapp_l14,x.qs_l14,x.sho_l14,x.nh_l14,x.pg_l14,x.rw_l14,x.rl_l14), ('Last 30 Days'::text,x.app_l30,x.outs_l30,x.w_l30,x.l_l30,x.sv_l30,x.hld_l30,x.k_l30,x.bb_l30,x.h_l30,x.ra_l30,x.er_l30,x.hr_l30,x.hbp_l30,x.ibb_l30,x.tbf_l30,x.pc_l30,x.cg_l30,x.gs_l30,x.rapp_l30,x.qs_l30,x.sho_l30,x.nh_l30,x.pg_l30,x.rw_l30,x.rl_l30), ('2026 Season'::text,x.app_season,x.outs_season,x.w_season,x.l_season,x.sv_season,x.hld_season,x.k_season,x.bb_season,x.h_season,x.ra_season,x.er_season,x.hr_season,x.hbp_season,x.ibb_season,x.tbf_season,x.pc_season,x.cg_season,x.gs_season,x.rapp_season,x.qs_season,x.sho_season,x.nh_season,x.pg_season,x.rw_season,x.rl_season), ('2026 Spring Training'::text,x.app_st,x.outs_st,x.w_st,x.l_st,x.sv_st,x.hld_st,x.k_st,x.bb_st,x.h_st,x.ra_st,x.er_st,x.hr_st,x.hbp_st,x.ibb_st,x.tbf_st,x.pc_st,x.cg_st,x.gs_st,x.rapp_st,x.qs_st,x.sho_st,x.nh_st,x.pg_st,x.rw_st,x.rl_st), ('2027 Season'::text,x.app_s27,x.outs_s27,x.w_s27,x.l_s27,x.sv_s27,x.hld_s27,x.k_s27,x.bb_s27,x.h_s27,x.ra_s27,x.er_s27,x.hr_s27,x.hbp_s27,x.ibb_s27,x.tbf_s27,x.pc_s27,x.cg_s27,x.gs_s27,x.rapp_s27,x.qs_s27,x.sho_s27,x.nh_s27,x.pg_s27,x.rw_s27,x.rl_s27), ('2027 Spring Training'::text,x.app_st27,x.outs_st27,x.w_st27,x.l_st27,x.sv_st27,x.hld_st27,x.k_st27,x.bb_st27,x.h_st27,x.ra_st27,x.er_st27,x.hr_st27,x.hbp_st27,x.ibb_st27,x.tbf_st27,x.pc_st27,x.cg_st27,x.gs_st27,x.rapp_st27,x.qs_st27,x.sho_st27,x.nh_st27,x.pg_st27,x.rw_st27,x.rl_st27)) v(time_window, app, total_outs, w, l, sv, hld, k, bb, h, ra, er, hr, hbp, ibb, tbf, pc, cg, gs, rapp, qs, sho, nh, pg, rw, rl))
          WHERE (((v.app > 0) OR (v.time_window = ANY (ARRAY['Today'::text, '2026 Season'::text, '2026 Spring Training'::text, '2027 Season'::text, '2027 Spring Training'::text]))) AND (v.time_window <> ALL (ARRAY['2026 Season'::text, '2026 Spring Training'::text])))
        ), combined_data AS (
         SELECT mv_pitching_stats_2025.player_id,
            mv_pitching_stats_2025.name,
            mv_pitching_stats_2025.time_window,
            mv_pitching_stats_2025.app,
            mv_pitching_stats_2025.total_outs,
            mv_pitching_stats_2025.w,
            mv_pitching_stats_2025.l,
            mv_pitching_stats_2025.sv,
            mv_pitching_stats_2025.hld,
            mv_pitching_stats_2025.k,
            mv_pitching_stats_2025.bb,
            mv_pitching_stats_2025.h,
            mv_pitching_stats_2025.ra,
            mv_pitching_stats_2025.er,
            mv_pitching_stats_2025.hr,
            mv_pitching_stats_2025.hbp,
            mv_pitching_stats_2025.ibb,
            mv_pitching_stats_2025.tbf,
            mv_pitching_stats_2025.pc,
            mv_pitching_stats_2025.cg,
            mv_pitching_stats_2025.gs,
            mv_pitching_stats_2025.rapp,
            mv_pitching_stats_2025.qs,
            mv_pitching_stats_2025.sho,
            mv_pitching_stats_2025.nh,
            mv_pitching_stats_2025.pg,
            mv_pitching_stats_2025.rw,
            mv_pitching_stats_2025.rl
           FROM mv_pitching_stats_2025
        UNION ALL
         SELECT unpivoted_2026.player_id,
            unpivoted_2026.name,
            unpivoted_2026.time_window,
            unpivoted_2026.app,
            unpivoted_2026.total_outs,
            unpivoted_2026.w,
            unpivoted_2026.l,
            unpivoted_2026.sv,
            unpivoted_2026.hld,
            unpivoted_2026.k,
            unpivoted_2026.bb,
            unpivoted_2026.h,
            unpivoted_2026.ra,
            unpivoted_2026.er,
            unpivoted_2026.hr,
            unpivoted_2026.hbp,
            unpivoted_2026.ibb,
            unpivoted_2026.tbf,
            unpivoted_2026.pc,
            unpivoted_2026.cg,
            unpivoted_2026.gs,
            unpivoted_2026.rapp,
            unpivoted_2026.qs,
            unpivoted_2026.sho,
            unpivoted_2026.nh,
            unpivoted_2026.pg,
            unpivoted_2026.rw,
            unpivoted_2026.rl
           FROM unpivoted_2026
        UNION ALL
         SELECT mv_pitching_stats_2026.player_id,
            mv_pitching_stats_2026.name,
            mv_pitching_stats_2026.time_window,
            mv_pitching_stats_2026.app,
            mv_pitching_stats_2026.total_outs,
            mv_pitching_stats_2026.w,
            mv_pitching_stats_2026.l,
            mv_pitching_stats_2026.sv,
            mv_pitching_stats_2026.hld,
            mv_pitching_stats_2026.k,
            mv_pitching_stats_2026.bb,
            mv_pitching_stats_2026.h,
            mv_pitching_stats_2026.ra,
            mv_pitching_stats_2026.er,
            mv_pitching_stats_2026.hr,
            mv_pitching_stats_2026.hbp,
            mv_pitching_stats_2026.ibb,
            mv_pitching_stats_2026.tbf,
            mv_pitching_stats_2026.pc,
            mv_pitching_stats_2026.cg,
            mv_pitching_stats_2026.gs,
            mv_pitching_stats_2026.rapp,
            mv_pitching_stats_2026.qs,
            mv_pitching_stats_2026.sho,
            mv_pitching_stats_2026.nh,
            mv_pitching_stats_2026.pg,
            mv_pitching_stats_2026.rw,
            mv_pitching_stats_2026.rl
           FROM mv_pitching_stats_2026
        ), final_calc AS (
         SELECT c.player_id,
            c.name,
            c.time_window,
            c.app,
            c.total_outs,
            c.w,
            c.l,
            c.sv,
            c.hld,
            c.k,
            c.bb,
            c.h,
            c.ra,
            c.er,
            c.hr,
            c.hbp,
            c.ibb,
            c.tbf,
            c.pc,
            c.cg,
            c.gs,
            c.rapp,
            c.qs,
            c.sho,
            c.nh,
            c.pg,
            c.rw,
            c.rl,
            (floor((c.total_outs / 3.0)) + ((((c.total_outs)::integer % 3))::numeric / 10.0)) AS ip,
                CASE
                    WHEN (c.total_outs = (0)::numeric) THEN 0.00
                    ELSE round((((COALESCE(c.er, (0)::bigint) * 9))::numeric / (c.total_outs / 3.0)), 2)
                END AS era,
                CASE
                    WHEN (c.total_outs = (0)::numeric) THEN 0.00
                    ELSE round((((COALESCE(c.bb, (0)::bigint) + COALESCE(c.h, (0)::bigint)))::numeric / (c.total_outs / 3.0)), 2)
                END AS whip,
                CASE
                    WHEN (c.total_outs = (0)::numeric) THEN 0.00
                    ELSE round((((COALESCE(c.k, (0)::bigint) * 9))::numeric / (c.total_outs / 3.0)), 2)
                END AS "k/9",
                CASE
                    WHEN (c.total_outs = (0)::numeric) THEN 0.00
                    ELSE round((((COALESCE(c.bb, (0)::bigint) * 9))::numeric / (c.total_outs / 3.0)), 2)
                END AS "bb/9",
                CASE
                    WHEN (c.total_outs = (0)::numeric) THEN 0.00
                    ELSE round((((COALESCE(c.h, (0)::bigint) * 9))::numeric / (c.total_outs / 3.0)), 2)
                END AS "h/9",
                CASE
                    WHEN (COALESCE(c.bb, (0)::bigint) = 0) THEN (c.k)::numeric
                    ELSE round(((c.k)::numeric / (c.bb)::numeric), 2)
                END AS "k/bb",
                CASE
                    WHEN ((COALESCE(c.w, (0)::bigint) + COALESCE(c.l, (0)::bigint)) = 0) THEN 0.000
                    ELSE round(((c.w)::numeric / ((c.w + c.l))::numeric), 3)
                END AS "win%",
                CASE
                    WHEN (COALESCE(c.tbf, (0)::bigint) = 0) THEN 0.000
                    ELSE round(((((COALESCE(c.h, (0)::bigint) + COALESCE(c.bb, (0)::bigint)) + COALESCE(c.hbp, (0)::bigint)))::numeric / (c.tbf)::numeric), 3)
                END AS obpa
           FROM combined_data c
        )
 SELECT f.player_id,
    p.name AS player_name,
    f.time_window,
    f.w,
    f.sv,
    f.k,
    f.era,
    f.whip,
    f.app,
    f."bb/9",
    f.bb,
    f.cg,
    f.er,
    f.ra,
    f.gs,
    f."h/9",
    f.h,
    f.hbp,
    f.hld,
    f.hr,
    f.ibb,
    f.ip,
    f."k/9",
    f."k/bb",
    f.l,
    f.nh,
    (COALESCE(f.sv, (0)::bigint) + COALESCE(f.hld, (0)::bigint)) AS "sv+hld",
    f.obpa,
    f.total_outs AS "out",
    f.pc,
    f.pg,
    f.qs,
    f.rapp,
    f.rl,
    f.rw,
    f.sho,
    f.tbf,
    f."win%"
   FROM (final_calc f
     JOIN player_list p ON ((f.player_id = p.player_id)))
  WHERE (p.batter_or_pitcher = 'pitcher'::text)
  ORDER BY
        CASE f.time_window
            WHEN 'Today'::text THEN 1
            WHEN 'Yesterday'::text THEN 2
            WHEN 'Last 7 Days'::text THEN 3
            WHEN 'Last 14 Days'::text THEN 4
            WHEN 'Last 30 Days'::text THEN 5
            WHEN '2026 Season'::text THEN 6
            WHEN '2026 Spring Training'::text THEN 7
            WHEN '2025 Season'::text THEN 8
            ELSE 99
        END, f.player_id;

insert into public.schema_migrations (version) values ('20270148_stats_summary_2026_mv') on conflict do nothing;
notify pgrst, 'reload schema';
