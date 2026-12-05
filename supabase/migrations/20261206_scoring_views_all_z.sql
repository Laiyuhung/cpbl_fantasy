-- 計分視圖補上「所有計分項目」的 Z 分數。
-- 原本 v_pitching_scoring 只輸出 12 個 Z 欄位、v_batting_scoring 只輸出 14 個，其餘計分項目（投手的 SV+HLD、QS、H、HR、BB…，
-- 打者的 AB、1B、2B、3B、XBH、TB、BB、HBP、SH、SF、CYC）在球員排名、玩家排名、自動選秀裡都被當成 0。
-- 這份只在兩個視圖的「尾端」新增欄位，既有欄位與 total_rating 完全不變（CREATE OR REPLACE VIEW 只允許這樣改）：
--   v_pitching_scoring 新增：z_rapp、z_out、z_tbf、z_pc、z_l、z_svhld、z_rw、z_rl、z_h、z_hr、z_bb、z_ibb、z_hbp、z_ra、z_er、z_qs、z_cg、z_sho、z_pg、z_nh、z_bb/9、z_k/bb、z_h/9
--   v_batting_scoring  新增：z_ab、z_1b、z_2b、z_3b、z_xbh、z_tb、z_bb、z_hbp、z_sh、z_sf、z_cyc
-- 算法與既有欄位完全相同（已用既有欄位對照驗證）：以有出賽（投手出局數>0／打者打數>0）的球員為母體，依時間區間分組，
--   · 「越高越好」的累計項目：(數值 − 平均) ÷ 標準差，不乘阻尼
--   · 「越低越好」的累計項目：−1 × (數值 − 平均) ÷ 標準差 × 阻尼
--   · 比率型（BB/9、K/BB、H/9）：用出局數加權的平均與標準差，一律乘阻尼
--   阻尼＝min(1, √(出局數／平均出局數))（投手）或 min(1, √(打席／平均打席))（打者）。
-- 「越低越好」的項目（打者 K、CS、GIDP；投手 L、RL、H、HR、BB、IBB、HBP、RA、ER、BB/9、H/9）乘上 -1，方向與網站其他地方一致。
-- 沒有資料依賴這兩個視圖（只有 draft_choose_player 與網站的排名會讀它），可重複執行。
-- 執行前請備份：已存到 C:\Users\laiyu\cpbl_fantasy_notes\backups\views\。

-- ── v_pitching_scoring ──────────────────────────────────────────────
create or replace view public.v_pitching_scoring as
 WITH source_data AS (
         SELECT v_pitching_summary.player_id,
            v_pitching_summary.player_name,
            v_pitching_summary.time_window,
            v_pitching_summary.w,
            v_pitching_summary.sv,
            v_pitching_summary.k,
            v_pitching_summary.era,
            v_pitching_summary.whip,
            v_pitching_summary.app,
            v_pitching_summary."bb/9",
            v_pitching_summary.bb,
            v_pitching_summary.cg,
            v_pitching_summary.er,
            v_pitching_summary.ra,
            v_pitching_summary.gs,
            v_pitching_summary."h/9",
            v_pitching_summary.h,
            v_pitching_summary.hbp,
            v_pitching_summary.hld,
            v_pitching_summary.hr,
            v_pitching_summary.ibb,
            v_pitching_summary.ip,
            v_pitching_summary."k/9",
            v_pitching_summary."k/bb",
            v_pitching_summary.l,
            v_pitching_summary.nh,
            v_pitching_summary."sv+hld",
            v_pitching_summary.obpa,
            v_pitching_summary."out",
            v_pitching_summary.pc,
            v_pitching_summary.pg,
            v_pitching_summary.qs,
            v_pitching_summary.rapp,
            v_pitching_summary.rl,
            v_pitching_summary.rw,
            v_pitching_summary.sho,
            v_pitching_summary.tbf,
            v_pitching_summary."win%"
           FROM v_pitching_summary
          WHERE v_pitching_summary."out" > 0::numeric
        ), population_stats AS (
         SELECT sd.player_id,
            sd.player_name,
            sd.time_window,
            sd.w,
            sd.sv,
            sd.k,
            sd.era,
            sd.whip,
            sd.app,
            sd."bb/9",
            sd.bb,
            sd.cg,
            sd.er,
            sd.ra,
            sd.gs,
            sd."h/9",
            sd.h,
            sd.hbp,
            sd.hld,
            sd.hr,
            sd.ibb,
            sd.ip,
            sd."k/9",
            sd."k/bb",
            sd.l,
            sd.nh,
            sd."sv+hld",
            sd.obpa,
            sd."out",
            sd.pc,
            sd.pg,
            sd.qs,
            sd.rapp,
            sd.rl,
            sd.rw,
            sd.sho,
            sd.tbf,
            sd."win%",
            avg(sd.ip) OVER w AS mu_ip,
            avg(sd.app) OVER w AS mu_app,
            stddev(sd.app) OVER w AS sd_app,
            avg(sd.gs) OVER w AS mu_gs,
            stddev(sd.gs) OVER w AS sd_gs,
            avg(sd.ip) OVER w AS mu_ip_stat,
            stddev(sd.ip) OVER w AS sd_ip,
            avg(sd."out") OVER w AS mu_outs,
            stddev(sd."out") OVER w AS sd_outs,
            avg(sd.w) OVER w AS mu_w,
            stddev(sd.w) OVER w AS sd_w,
            avg(sd.sv) OVER w AS mu_sv,
            stddev(sd.sv) OVER w AS sd_sv,
            avg(sd.hld) OVER w AS mu_hld,
            stddev(sd.hld) OVER w AS sd_hld,
            avg(sd.k) OVER w AS mu_k,
            stddev(sd.k) OVER w AS sd_k,
            avg(sd.l) OVER w AS mu_l,
            stddev(sd.l) OVER w AS sd_l,
            avg(sd.h) OVER w AS mu_h,
            stddev(sd.h) OVER w AS sd_h,
            avg(sd.bb) OVER w AS mu_bb,
            stddev(sd.bb) OVER w AS sd_bb,
            avg(sd.er) OVER w AS mu_er,
            stddev(sd.er) OVER w AS sd_er,
            sum(sd."win%" * sd."out") OVER w / NULLIF(sum(sd."out") OVER w, 0::numeric) AS w_mu_win_pct,
            sum(sd."k/9" * sd."out") OVER w / NULLIF(sum(sd."out") OVER w, 0::numeric) AS w_mu_k9,
            sum(sd.era * sd."out") OVER w / NULLIF(sum(sd."out") OVER w, 0::numeric) AS w_mu_era,
            sum(sd.whip * sd."out") OVER w / NULLIF(sum(sd."out") OVER w, 0::numeric) AS w_mu_whip,
            sum(sd.obpa * sd.tbf::numeric) OVER w / NULLIF(sum(sd.tbf) OVER w, 0::numeric) AS w_mu_obpa
           FROM source_data sd
          WINDOW w AS (PARTITION BY sd.time_window)
        ), z_score_calc AS (
         SELECT ps.player_id,
            ps.player_name,
            ps.time_window,
            ps.w,
            ps.sv,
            ps.k,
            ps.era,
            ps.whip,
            ps.app,
            ps."bb/9",
            ps.bb,
            ps.cg,
            ps.er,
            ps.ra,
            ps.gs,
            ps."h/9",
            ps.h,
            ps.hbp,
            ps.hld,
            ps.hr,
            ps.ibb,
            ps.ip,
            ps."k/9",
            ps."k/bb",
            ps.l,
            ps.nh,
            ps."sv+hld",
            ps.obpa,
            ps."out",
            ps.pc,
            ps.pg,
            ps.qs,
            ps.rapp,
            ps.rl,
            ps.rw,
            ps.sho,
            ps.tbf,
            ps."win%",
            ps.mu_ip,
            ps.mu_app,
            ps.sd_app,
            ps.mu_gs,
            ps.sd_gs,
            ps.mu_ip_stat,
            ps.sd_ip,
            ps.mu_outs,
            ps.sd_outs,
            ps.mu_w,
            ps.sd_w,
            ps.mu_sv,
            ps.sd_sv,
            ps.mu_hld,
            ps.sd_hld,
            ps.mu_k,
            ps.sd_k,
            ps.mu_l,
            ps.sd_l,
            ps.mu_h,
            ps.sd_h,
            ps.mu_bb,
            ps.sd_bb,
            ps.mu_er,
            ps.sd_er,
            ps.w_mu_win_pct,
            ps.w_mu_k9,
            ps.w_mu_era,
            ps.w_mu_whip,
            ps.w_mu_obpa,
            sqrt(sum(ps."out" * power(ps."win%" - ps.w_mu_win_pct, 2::numeric)) OVER w / NULLIF(sum(ps."out") OVER w, 0::numeric)) AS w_sd_win_pct,
            sqrt(sum(ps."out" * power(ps."k/9" - ps.w_mu_k9, 2::numeric)) OVER w / NULLIF(sum(ps."out") OVER w, 0::numeric)) AS w_sd_k9,
            sqrt(sum(ps."out" * power(ps.era - ps.w_mu_era, 2::numeric)) OVER w / NULLIF(sum(ps."out") OVER w, 0::numeric)) AS w_sd_era,
            sqrt(sum(ps."out" * power(ps.whip - ps.w_mu_whip, 2::numeric)) OVER w / NULLIF(sum(ps."out") OVER w, 0::numeric)) AS w_sd_whip,
            sqrt(sum(ps.tbf::numeric * power(ps.obpa - ps.w_mu_obpa, 2::numeric)) OVER w / NULLIF(sum(ps.tbf) OVER w, 0::numeric)) AS w_sd_obpa,
            LEAST(1.0, sqrt(ps."out" / NULLIF(ps.mu_outs, 0::numeric))) AS damping
           FROM population_stats ps
          WINDOW w AS (PARTITION BY ps.time_window)
        ), final_z_scores AS (
         SELECT zc.player_id,
            zc.player_name,
            zc.time_window,
            zc.w,
            zc.sv,
            zc.k,
            zc.era,
            zc.whip,
            zc.app,
            zc."bb/9",
            zc.bb,
            zc.cg,
            zc.er,
            zc.ra,
            zc.gs,
            zc."h/9",
            zc.h,
            zc.hbp,
            zc.hld,
            zc.hr,
            zc.ibb,
            zc.ip,
            zc."k/9",
            zc."k/bb",
            zc.l,
            zc.nh,
            zc."sv+hld",
            zc.obpa,
            zc."out",
            zc.pc,
            zc.pg,
            zc.qs,
            zc.rapp,
            zc.rl,
            zc.rw,
            zc.sho,
            zc.tbf,
            zc."win%",
            zc.mu_ip,
            zc.mu_app,
            zc.sd_app,
            zc.mu_gs,
            zc.sd_gs,
            zc.mu_ip_stat,
            zc.sd_ip,
            zc.mu_outs,
            zc.sd_outs,
            zc.mu_w,
            zc.sd_w,
            zc.mu_sv,
            zc.sd_sv,
            zc.mu_hld,
            zc.sd_hld,
            zc.mu_k,
            zc.sd_k,
            zc.mu_l,
            zc.sd_l,
            zc.mu_h,
            zc.sd_h,
            zc.mu_bb,
            zc.sd_bb,
            zc.mu_er,
            zc.sd_er,
            zc.w_mu_win_pct,
            zc.w_mu_k9,
            zc.w_mu_era,
            zc.w_mu_whip,
            zc.w_mu_obpa,
            zc.w_sd_win_pct,
            zc.w_sd_k9,
            zc.w_sd_era,
            zc.w_sd_whip,
            zc.w_sd_obpa,
            zc.damping,
                CASE
                    WHEN COALESCE(zc.sd_app, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.app::numeric - zc.mu_app) / zc.sd_app
                END AS z_app,
                CASE
                    WHEN COALESCE(zc.sd_gs, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.gs::numeric - zc.mu_gs) / zc.sd_gs
                END AS z_gs,
                CASE
                    WHEN COALESCE(zc.sd_ip, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.ip - zc.mu_ip_stat) / zc.sd_ip
                END AS z_ip,
                CASE
                    WHEN COALESCE(zc.sd_w, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.w::numeric - zc.mu_w) / zc.sd_w
                END AS z_w,
                CASE
                    WHEN COALESCE(zc.sd_sv, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.sv::numeric - zc.mu_sv) / zc.sd_sv
                END AS z_sv,
                CASE
                    WHEN COALESCE(zc.sd_hld, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.hld::numeric - zc.mu_hld) / zc.sd_hld
                END AS z_hld,
                CASE
                    WHEN COALESCE(zc.sd_k, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.k::numeric - zc.mu_k) / zc.sd_k
                END AS z_k,
                CASE
                    WHEN COALESCE(zc.sd_l, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE '-1.0'::numeric * ((zc.l::numeric - zc.mu_l) / zc.sd_l) * zc.damping
                END AS z_l,
                CASE
                    WHEN COALESCE(zc.sd_h, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE '-1.0'::numeric * ((zc.h::numeric - zc.mu_h) / zc.sd_h) * zc.damping
                END AS z_h,
                CASE
                    WHEN COALESCE(zc.sd_bb, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE '-1.0'::numeric * ((zc.bb::numeric - zc.mu_bb) / zc.sd_bb) * zc.damping
                END AS z_bb,
                CASE
                    WHEN COALESCE(zc.sd_er, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE '-1.0'::numeric * ((zc.er::numeric - zc.mu_er) / zc.sd_er) * zc.damping
                END AS z_er,
                CASE
                    WHEN COALESCE(zc.w_sd_win_pct, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc."win%" - zc.w_mu_win_pct) / zc.w_sd_win_pct * zc.damping
                END AS z_win_pct,
                CASE
                    WHEN COALESCE(zc.w_sd_k9, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc."k/9" - zc.w_mu_k9) / zc.w_sd_k9 * zc.damping
                END AS z_k9,
                CASE
                    WHEN COALESCE(zc.w_sd_era, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE '-1.0'::numeric * ((zc.era - zc.w_mu_era) / zc.w_sd_era) * zc.damping
                END AS z_era,
                CASE
                    WHEN COALESCE(zc.w_sd_whip, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE '-1.0'::numeric * ((zc.whip - zc.w_mu_whip) / zc.w_sd_whip) * zc.damping
                END AS z_whip,
                CASE
                    WHEN COALESCE(zc.w_sd_obpa, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE '-1.0'::numeric * ((zc.obpa - zc.w_mu_obpa) / zc.w_sd_obpa) * zc.damping
                END AS z_obpa
           FROM z_score_calc zc
        ), score_summary AS (
         SELECT final_z_scores.player_id,
            final_z_scores.player_name,
            final_z_scores.time_window,
            final_z_scores.w,
            final_z_scores.sv,
            final_z_scores.k,
            final_z_scores.era,
            final_z_scores.whip,
            final_z_scores.app,
            final_z_scores."bb/9",
            final_z_scores.bb,
            final_z_scores.cg,
            final_z_scores.er,
            final_z_scores.ra,
            final_z_scores.gs,
            final_z_scores."h/9",
            final_z_scores.h,
            final_z_scores.hbp,
            final_z_scores.hld,
            final_z_scores.hr,
            final_z_scores.ibb,
            final_z_scores.ip,
            final_z_scores."k/9",
            final_z_scores."k/bb",
            final_z_scores.l,
            final_z_scores.nh,
            final_z_scores."sv+hld",
            final_z_scores.obpa,
            final_z_scores."out",
            final_z_scores.pc,
            final_z_scores.pg,
            final_z_scores.qs,
            final_z_scores.rapp,
            final_z_scores.rl,
            final_z_scores.rw,
            final_z_scores.sho,
            final_z_scores.tbf,
            final_z_scores."win%",
            final_z_scores.mu_ip,
            final_z_scores.mu_app,
            final_z_scores.sd_app,
            final_z_scores.mu_gs,
            final_z_scores.sd_gs,
            final_z_scores.mu_ip_stat,
            final_z_scores.sd_ip,
            final_z_scores.mu_outs,
            final_z_scores.sd_outs,
            final_z_scores.mu_w,
            final_z_scores.sd_w,
            final_z_scores.mu_sv,
            final_z_scores.sd_sv,
            final_z_scores.mu_hld,
            final_z_scores.sd_hld,
            final_z_scores.mu_k,
            final_z_scores.sd_k,
            final_z_scores.mu_l,
            final_z_scores.sd_l,
            final_z_scores.mu_h,
            final_z_scores.sd_h,
            final_z_scores.mu_bb,
            final_z_scores.sd_bb,
            final_z_scores.mu_er,
            final_z_scores.sd_er,
            final_z_scores.w_mu_win_pct,
            final_z_scores.w_mu_k9,
            final_z_scores.w_mu_era,
            final_z_scores.w_mu_whip,
            final_z_scores.w_mu_obpa,
            final_z_scores.w_sd_win_pct,
            final_z_scores.w_sd_k9,
            final_z_scores.w_sd_era,
            final_z_scores.w_sd_whip,
            final_z_scores.w_sd_obpa,
            final_z_scores.damping,
            final_z_scores.z_app,
            final_z_scores.z_gs,
            final_z_scores.z_ip,
            final_z_scores.z_w,
            final_z_scores.z_sv,
            final_z_scores.z_hld,
            final_z_scores.z_k,
            final_z_scores.z_l,
            final_z_scores.z_h,
            final_z_scores.z_bb,
            final_z_scores.z_er,
            final_z_scores.z_win_pct,
            final_z_scores.z_k9,
            final_z_scores.z_era,
            final_z_scores.z_whip,
            final_z_scores.z_obpa,
            COALESCE(final_z_scores.z_app, 0::numeric) + COALESCE(final_z_scores.z_gs, 0::numeric) + COALESCE(final_z_scores.z_ip, 0::numeric) + COALESCE(final_z_scores.z_w, 0::numeric) + COALESCE(final_z_scores.z_sv, 0::numeric) + COALESCE(final_z_scores.z_hld, 0::numeric) + COALESCE(final_z_scores.z_k, 0::numeric) + COALESCE(final_z_scores.z_l, 0::numeric) + COALESCE(final_z_scores.z_h, 0::numeric) + COALESCE(final_z_scores.z_bb, 0::numeric) + COALESCE(final_z_scores.z_er, 0::numeric) + COALESCE(final_z_scores.z_win_pct, 0::numeric) + COALESCE(final_z_scores.z_k9, 0::numeric) + COALESCE(final_z_scores.z_era, 0::numeric) + COALESCE(final_z_scores.z_whip, 0::numeric) + COALESCE(final_z_scores.z_obpa, 0::numeric) AS z_total_sum,
                CASE final_z_scores.time_window
                    WHEN 'Today'::text THEN 1
                    WHEN 'Yesterday'::text THEN 2
                    WHEN 'Last 7 Days'::text THEN 3
                    WHEN 'Last 14 Days'::text THEN 4
                    WHEN 'Last 30 Days'::text THEN 5
                    WHEN '2026 Season'::text THEN 6
                    WHEN '2026 Spring Training'::text THEN 7
                    WHEN '2025 Season'::text THEN 8
                    ELSE 99
                END AS time_sort
           FROM final_z_scores
        ), extra AS (
         SELECT b.player_id, b.time_window,
        CASE WHEN COALESCE(b.sd_rapp, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."rapp"::numeric - b.mu_rapp) / b.sd_rapp END AS "z_rapp",
        CASE WHEN COALESCE(b.sd_outs, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."out"::numeric - b.mu_outs) / b.sd_outs END AS "z_out",
        CASE WHEN COALESCE(b.sd_tbf, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."tbf"::numeric - b.mu_tbf) / b.sd_tbf END AS "z_tbf",
        CASE WHEN COALESCE(b.sd_pc, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."pc"::numeric - b.mu_pc) / b.sd_pc END AS "z_pc",
        CASE WHEN COALESCE(b.sd_l, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE '-1.0'::numeric * ((b."l"::numeric - b.mu_l) / b.sd_l) * b.damping END AS "z_l",
        CASE WHEN COALESCE(b.sd_svhld, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."sv+hld"::numeric - b.mu_svhld) / b.sd_svhld END AS "z_svhld",
        CASE WHEN COALESCE(b.sd_rw, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."rw"::numeric - b.mu_rw) / b.sd_rw END AS "z_rw",
        CASE WHEN COALESCE(b.sd_rl, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE '-1.0'::numeric * ((b."rl"::numeric - b.mu_rl) / b.sd_rl) * b.damping END AS "z_rl",
        CASE WHEN COALESCE(b.sd_h, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE '-1.0'::numeric * ((b."h"::numeric - b.mu_h) / b.sd_h) * b.damping END AS "z_h",
        CASE WHEN COALESCE(b.sd_hr, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE '-1.0'::numeric * ((b."hr"::numeric - b.mu_hr) / b.sd_hr) * b.damping END AS "z_hr",
        CASE WHEN COALESCE(b.sd_bb, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE '-1.0'::numeric * ((b."bb"::numeric - b.mu_bb) / b.sd_bb) * b.damping END AS "z_bb",
        CASE WHEN COALESCE(b.sd_ibb, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE '-1.0'::numeric * ((b."ibb"::numeric - b.mu_ibb) / b.sd_ibb) * b.damping END AS "z_ibb",
        CASE WHEN COALESCE(b.sd_hbp, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE '-1.0'::numeric * ((b."hbp"::numeric - b.mu_hbp) / b.sd_hbp) * b.damping END AS "z_hbp",
        CASE WHEN COALESCE(b.sd_ra, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE '-1.0'::numeric * ((b."ra"::numeric - b.mu_ra) / b.sd_ra) * b.damping END AS "z_ra",
        CASE WHEN COALESCE(b.sd_er, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE '-1.0'::numeric * ((b."er"::numeric - b.mu_er) / b.sd_er) * b.damping END AS "z_er",
        CASE WHEN COALESCE(b.sd_qs, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."qs"::numeric - b.mu_qs) / b.sd_qs END AS "z_qs",
        CASE WHEN COALESCE(b.sd_cg, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."cg"::numeric - b.mu_cg) / b.sd_cg END AS "z_cg",
        CASE WHEN COALESCE(b.sd_sho, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."sho"::numeric - b.mu_sho) / b.sd_sho END AS "z_sho",
        CASE WHEN COALESCE(b.sd_pg, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."pg"::numeric - b.mu_pg) / b.sd_pg END AS "z_pg",
        CASE WHEN COALESCE(b.sd_nh, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."nh"::numeric - b.mu_nh) / b.sd_nh END AS "z_nh",
        CASE WHEN COALESCE(b.wsd_bb9, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE '-1.0'::numeric * ((b."bb/9" - b.wmu_bb9) / b.wsd_bb9) * b.damping END AS "z_bb/9",
        CASE WHEN COALESCE(b.wsd_kbb, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE ((b."k/bb" - b.wmu_kbb) / b.wsd_kbb) * b.damping END AS "z_k/bb",
        CASE WHEN COALESCE(b.wsd_h9, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE '-1.0'::numeric * ((b."h/9" - b.wmu_h9) / b.wsd_h9) * b.damping END AS "z_h/9"
           FROM (
                 SELECT a.*,
            sqrt(sum(a."out"::numeric * power(a."bb/9" - a.wmu_bb9, 2::numeric)) FILTER (WHERE a."bb/9" IS NOT NULL) OVER w / NULLIF(sum(a."out"::numeric) FILTER (WHERE a."bb/9" IS NOT NULL) OVER w, 0::numeric)) AS wsd_bb9,
            sqrt(sum(a."out"::numeric * power(a."k/bb" - a.wmu_kbb, 2::numeric)) FILTER (WHERE a."k/bb" IS NOT NULL) OVER w / NULLIF(sum(a."out"::numeric) FILTER (WHERE a."k/bb" IS NOT NULL) OVER w, 0::numeric)) AS wsd_kbb,
            sqrt(sum(a."out"::numeric * power(a."h/9" - a.wmu_h9, 2::numeric)) FILTER (WHERE a."h/9" IS NOT NULL) OVER w / NULLIF(sum(a."out"::numeric) FILTER (WHERE a."h/9" IS NOT NULL) OVER w, 0::numeric)) AS wsd_h9
                   FROM (
                         SELECT s.player_id, s.time_window,
                                s."rapp", s."out", s."tbf", s."pc", s."l", s."sv+hld", s."rw", s."rl", s."h", s."hr", s."bb", s."ibb", s."hbp", s."ra", s."er", s."qs", s."cg", s."sho", s."pg", s."nh", s."bb/9", s."k/bb", s."h/9",
                                LEAST(1.0, sqrt(s."out" / NULLIF(avg(s."out") OVER w, 0::numeric))) AS damping,
            avg(s."rapp"::numeric) OVER w AS mu_rapp,
            stddev(s."rapp"::numeric) OVER w AS sd_rapp,
            avg(s."out"::numeric) OVER w AS mu_outs,
            stddev(s."out"::numeric) OVER w AS sd_outs,
            avg(s."tbf"::numeric) OVER w AS mu_tbf,
            stddev(s."tbf"::numeric) OVER w AS sd_tbf,
            avg(s."pc"::numeric) OVER w AS mu_pc,
            stddev(s."pc"::numeric) OVER w AS sd_pc,
            avg(s."l"::numeric) OVER w AS mu_l,
            stddev(s."l"::numeric) OVER w AS sd_l,
            avg(s."sv+hld"::numeric) OVER w AS mu_svhld,
            stddev(s."sv+hld"::numeric) OVER w AS sd_svhld,
            avg(s."rw"::numeric) OVER w AS mu_rw,
            stddev(s."rw"::numeric) OVER w AS sd_rw,
            avg(s."rl"::numeric) OVER w AS mu_rl,
            stddev(s."rl"::numeric) OVER w AS sd_rl,
            avg(s."h"::numeric) OVER w AS mu_h,
            stddev(s."h"::numeric) OVER w AS sd_h,
            avg(s."hr"::numeric) OVER w AS mu_hr,
            stddev(s."hr"::numeric) OVER w AS sd_hr,
            avg(s."bb"::numeric) OVER w AS mu_bb,
            stddev(s."bb"::numeric) OVER w AS sd_bb,
            avg(s."ibb"::numeric) OVER w AS mu_ibb,
            stddev(s."ibb"::numeric) OVER w AS sd_ibb,
            avg(s."hbp"::numeric) OVER w AS mu_hbp,
            stddev(s."hbp"::numeric) OVER w AS sd_hbp,
            avg(s."ra"::numeric) OVER w AS mu_ra,
            stddev(s."ra"::numeric) OVER w AS sd_ra,
            avg(s."er"::numeric) OVER w AS mu_er,
            stddev(s."er"::numeric) OVER w AS sd_er,
            avg(s."qs"::numeric) OVER w AS mu_qs,
            stddev(s."qs"::numeric) OVER w AS sd_qs,
            avg(s."cg"::numeric) OVER w AS mu_cg,
            stddev(s."cg"::numeric) OVER w AS sd_cg,
            avg(s."sho"::numeric) OVER w AS mu_sho,
            stddev(s."sho"::numeric) OVER w AS sd_sho,
            avg(s."pg"::numeric) OVER w AS mu_pg,
            stddev(s."pg"::numeric) OVER w AS sd_pg,
            avg(s."nh"::numeric) OVER w AS mu_nh,
            stddev(s."nh"::numeric) OVER w AS sd_nh,
            sum(s."bb/9" * s."out"::numeric) FILTER (WHERE s."bb/9" IS NOT NULL) OVER w / NULLIF(sum(s."out"::numeric) FILTER (WHERE s."bb/9" IS NOT NULL) OVER w, 0::numeric) AS wmu_bb9,
            sum(s."k/bb" * s."out"::numeric) FILTER (WHERE s."k/bb" IS NOT NULL) OVER w / NULLIF(sum(s."out"::numeric) FILTER (WHERE s."k/bb" IS NOT NULL) OVER w, 0::numeric) AS wmu_kbb,
            sum(s."h/9" * s."out"::numeric) FILTER (WHERE s."h/9" IS NOT NULL) OVER w / NULLIF(sum(s."out"::numeric) FILTER (WHERE s."h/9" IS NOT NULL) OVER w, 0::numeric) AS wmu_h9
                           FROM source_data s
                          WINDOW w AS (PARTITION BY s.time_window)
                       ) a
                  WINDOW w AS (PARTITION BY a.time_window)
                ) b
        )
 SELECT score_summary.player_id,
    score_summary.player_name,
    score_summary.time_window,
    round(score_summary.z_app, 2) AS z_app,
    round(score_summary.z_gs, 2) AS z_gs,
    round(score_summary.z_ip, 2) AS z_ip,
    round(score_summary.z_w, 2) AS z_w,
    round(score_summary.z_sv, 2) AS z_sv,
    round(score_summary.z_hld, 2) AS z_hld,
    round(score_summary.z_k, 2) AS z_k,
    round(score_summary.z_era, 2) AS z_era,
    round(score_summary.z_whip, 2) AS z_whip,
    round(score_summary.z_win_pct, 2) AS "z_win%",
    round(score_summary.z_k9, 2) AS "z_k/9",
    round(score_summary.z_obpa, 2) AS z_obpa,
    round(50.0 + score_summary.z_total_sum * 10.0, 1) AS total_rating,
    round(ex."z_rapp", 2) AS "z_rapp",
    round(ex."z_out", 2) AS "z_out",
    round(ex."z_tbf", 2) AS "z_tbf",
    round(ex."z_pc", 2) AS "z_pc",
    round(ex."z_l", 2) AS "z_l",
    round(ex."z_svhld", 2) AS "z_svhld",
    round(ex."z_rw", 2) AS "z_rw",
    round(ex."z_rl", 2) AS "z_rl",
    round(ex."z_h", 2) AS "z_h",
    round(ex."z_hr", 2) AS "z_hr",
    round(ex."z_bb", 2) AS "z_bb",
    round(ex."z_ibb", 2) AS "z_ibb",
    round(ex."z_hbp", 2) AS "z_hbp",
    round(ex."z_ra", 2) AS "z_ra",
    round(ex."z_er", 2) AS "z_er",
    round(ex."z_qs", 2) AS "z_qs",
    round(ex."z_cg", 2) AS "z_cg",
    round(ex."z_sho", 2) AS "z_sho",
    round(ex."z_pg", 2) AS "z_pg",
    round(ex."z_nh", 2) AS "z_nh",
    round(ex."z_bb/9", 2) AS "z_bb/9",
    round(ex."z_k/bb", 2) AS "z_k/bb",
    round(ex."z_h/9", 2) AS "z_h/9"
   FROM score_summary
   LEFT JOIN extra ex ON ex.player_id = score_summary.player_id AND ex.time_window = score_summary.time_window
  ORDER BY score_summary.time_sort, (round(50.0 + score_summary.z_total_sum * 10.0, 1)) DESC;

-- ── v_batting_scoring ──────────────────────────────────────────────
create or replace view public.v_batting_scoring as
 WITH source_data AS (
         SELECT v_batting_summary.player_id,
            v_batting_summary.player_name,
            v_batting_summary.time_window,
            v_batting_summary.r,
            v_batting_summary.hr,
            v_batting_summary.rbi,
            v_batting_summary.sb,
            v_batting_summary.cs,
            v_batting_summary.k,
            v_batting_summary.avg,
            v_batting_summary."1b",
            v_batting_summary."2b",
            v_batting_summary."3b",
            v_batting_summary.ab,
            v_batting_summary.bb,
            v_batting_summary.cyc,
            v_batting_summary.gidp,
            v_batting_summary.gp,
            v_batting_summary.h,
            v_batting_summary.hbp,
            v_batting_summary.obp,
            v_batting_summary.ops,
            v_batting_summary.pa,
            v_batting_summary.sf,
            v_batting_summary.sh,
            v_batting_summary.slg,
            v_batting_summary.tb,
            v_batting_summary.xbh
           FROM v_batting_summary
          WHERE v_batting_summary.ab > 0
        ), population_stats AS (
         SELECT sd.player_id,
            sd.player_name,
            sd.time_window,
            sd.r,
            sd.hr,
            sd.rbi,
            sd.sb,
            sd.cs,
            sd.k,
            sd.avg,
            sd."1b",
            sd."2b",
            sd."3b",
            sd.ab,
            sd.bb,
            sd.cyc,
            sd.gidp,
            sd.gp,
            sd.h,
            sd.hbp,
            sd.obp,
            sd.ops,
            sd.pa,
            sd.sf,
            sd.sh,
            sd.slg,
            sd.tb,
            sd.xbh,
            avg(sd.pa) OVER w AS mu_pa_stat,
            stddev(sd.pa) OVER w AS sd_pa,
            avg(sd.gp) OVER w AS mu_gp,
            stddev(sd.gp) OVER w AS sd_gp,
            avg(sd.ab) OVER w AS mu_ab,
            stddev(sd.ab) OVER w AS sd_ab,
            avg(sd.h) OVER w AS mu_h,
            stddev(sd.h) OVER w AS sd_h,
            avg(sd.hr) OVER w AS mu_hr,
            stddev(sd.hr) OVER w AS sd_hr,
            avg(sd.r) OVER w AS mu_r,
            stddev(sd.r) OVER w AS sd_r,
            avg(sd.rbi) OVER w AS mu_rbi,
            stddev(sd.rbi) OVER w AS sd_rbi,
            avg(sd.sb) OVER w AS mu_sb,
            stddev(sd.sb) OVER w AS sd_sb,
            avg(sd.k) OVER w AS mu_k,
            stddev(sd.k) OVER w AS sd_k,
            avg(sd.cs) OVER w AS mu_cs,
            stddev(sd.cs) OVER w AS sd_cs,
            avg(sd.gidp) OVER w AS mu_gidp,
            stddev(sd.gidp) OVER w AS sd_gidp,
            sum(sd.avg * sd.pa::numeric) OVER w / NULLIF(sum(sd.pa) OVER w, 0::numeric) AS w_mu_avg,
            sum(sd.obp * sd.pa::numeric) OVER w / NULLIF(sum(sd.pa) OVER w, 0::numeric) AS w_mu_obp,
            sum(sd.slg * sd.pa::numeric) OVER w / NULLIF(sum(sd.pa) OVER w, 0::numeric) AS w_mu_slg,
            sum(sd.ops * sd.pa::numeric) OVER w / NULLIF(sum(sd.pa) OVER w, 0::numeric) AS w_mu_ops
           FROM source_data sd
          WINDOW w AS (PARTITION BY sd.time_window)
        ), z_score_calc AS (
         SELECT ps.player_id,
            ps.player_name,
            ps.time_window,
            ps.r,
            ps.hr,
            ps.rbi,
            ps.sb,
            ps.cs,
            ps.k,
            ps.avg,
            ps."1b",
            ps."2b",
            ps."3b",
            ps.ab,
            ps.bb,
            ps.cyc,
            ps.gidp,
            ps.gp,
            ps.h,
            ps.hbp,
            ps.obp,
            ps.ops,
            ps.pa,
            ps.sf,
            ps.sh,
            ps.slg,
            ps.tb,
            ps.xbh,
            ps.mu_pa_stat,
            ps.sd_pa,
            ps.mu_gp,
            ps.sd_gp,
            ps.mu_ab,
            ps.sd_ab,
            ps.mu_h,
            ps.sd_h,
            ps.mu_hr,
            ps.sd_hr,
            ps.mu_r,
            ps.sd_r,
            ps.mu_rbi,
            ps.sd_rbi,
            ps.mu_sb,
            ps.sd_sb,
            ps.mu_k,
            ps.sd_k,
            ps.mu_cs,
            ps.sd_cs,
            ps.mu_gidp,
            ps.sd_gidp,
            ps.w_mu_avg,
            ps.w_mu_obp,
            ps.w_mu_slg,
            ps.w_mu_ops,
            sqrt(sum(ps.pa::numeric * power(ps.avg - ps.w_mu_avg, 2::numeric)) OVER w / NULLIF(sum(ps.pa) OVER w, 0::numeric)) AS w_sd_avg,
            sqrt(sum(ps.pa::numeric * power(ps.obp - ps.w_mu_obp, 2::numeric)) OVER w / NULLIF(sum(ps.pa) OVER w, 0::numeric)) AS w_sd_obp,
            sqrt(sum(ps.pa::numeric * power(ps.slg - ps.w_mu_slg, 2::numeric)) OVER w / NULLIF(sum(ps.pa) OVER w, 0::numeric)) AS w_sd_slg,
            sqrt(sum(ps.pa::numeric * power(ps.ops - ps.w_mu_ops, 2::numeric)) OVER w / NULLIF(sum(ps.pa) OVER w, 0::numeric)) AS w_sd_ops,
            LEAST(1.0, sqrt(ps.pa::numeric / NULLIF(ps.mu_pa_stat, 0::numeric))) AS damping
           FROM population_stats ps
          WINDOW w AS (PARTITION BY ps.time_window)
        ), final_z_scores AS (
         SELECT zc.player_id,
            zc.player_name,
            zc.time_window,
            zc.r,
            zc.hr,
            zc.rbi,
            zc.sb,
            zc.cs,
            zc.k,
            zc.avg,
            zc."1b",
            zc."2b",
            zc."3b",
            zc.ab,
            zc.bb,
            zc.cyc,
            zc.gidp,
            zc.gp,
            zc.h,
            zc.hbp,
            zc.obp,
            zc.ops,
            zc.pa,
            zc.sf,
            zc.sh,
            zc.slg,
            zc.tb,
            zc.xbh,
            zc.mu_pa_stat,
            zc.sd_pa,
            zc.mu_gp,
            zc.sd_gp,
            zc.mu_ab,
            zc.sd_ab,
            zc.mu_h,
            zc.sd_h,
            zc.mu_hr,
            zc.sd_hr,
            zc.mu_r,
            zc.sd_r,
            zc.mu_rbi,
            zc.sd_rbi,
            zc.mu_sb,
            zc.sd_sb,
            zc.mu_k,
            zc.sd_k,
            zc.mu_cs,
            zc.sd_cs,
            zc.mu_gidp,
            zc.sd_gidp,
            zc.w_mu_avg,
            zc.w_mu_obp,
            zc.w_mu_slg,
            zc.w_mu_ops,
            zc.w_sd_avg,
            zc.w_sd_obp,
            zc.w_sd_slg,
            zc.w_sd_ops,
            zc.damping,
                CASE
                    WHEN COALESCE(zc.sd_gp, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.gp::numeric - zc.mu_gp) / zc.sd_gp
                END AS z_gp,
                CASE
                    WHEN COALESCE(zc.sd_pa, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.pa::numeric - zc.mu_pa_stat) / zc.sd_pa
                END AS z_pa,
                CASE
                    WHEN COALESCE(zc.sd_h, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.h::numeric - zc.mu_h) / zc.sd_h
                END AS z_h,
                CASE
                    WHEN COALESCE(zc.sd_hr, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.hr::numeric - zc.mu_hr) / zc.sd_hr
                END AS z_hr,
                CASE
                    WHEN COALESCE(zc.sd_r, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.r::numeric - zc.mu_r) / zc.sd_r
                END AS z_r,
                CASE
                    WHEN COALESCE(zc.sd_rbi, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.rbi::numeric - zc.mu_rbi) / zc.sd_rbi
                END AS z_rbi,
                CASE
                    WHEN COALESCE(zc.sd_sb, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.sb::numeric - zc.mu_sb) / zc.sd_sb
                END AS z_sb,
                CASE
                    WHEN COALESCE(zc.sd_k, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE '-1.0'::numeric * ((zc.k::numeric - zc.mu_k) / zc.sd_k) * zc.damping
                END AS z_k,
                CASE
                    WHEN COALESCE(zc.sd_cs, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE '-1.0'::numeric * ((zc.cs::numeric - zc.mu_cs) / zc.sd_cs) * zc.damping
                END AS z_cs,
                CASE
                    WHEN COALESCE(zc.sd_gidp, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE '-1.0'::numeric * ((zc.gidp::numeric - zc.mu_gidp) / zc.sd_gidp) * zc.damping
                END AS z_gidp,
                CASE
                    WHEN COALESCE(zc.w_sd_avg, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.avg - zc.w_mu_avg) / zc.w_sd_avg * zc.damping
                END AS z_avg,
                CASE
                    WHEN COALESCE(zc.w_sd_obp, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.obp - zc.w_mu_obp) / zc.w_sd_obp * zc.damping
                END AS z_obp,
                CASE
                    WHEN COALESCE(zc.w_sd_slg, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.slg - zc.w_mu_slg) / zc.w_sd_slg * zc.damping
                END AS z_slg,
                CASE
                    WHEN COALESCE(zc.w_sd_ops, 0::numeric) = 0::numeric THEN 0::numeric
                    ELSE (zc.ops - zc.w_mu_ops) / zc.w_sd_ops * zc.damping
                END AS z_ops
           FROM z_score_calc zc
        ), score_summary AS (
         SELECT final_z_scores.player_id,
            final_z_scores.player_name,
            final_z_scores.time_window,
            final_z_scores.r,
            final_z_scores.hr,
            final_z_scores.rbi,
            final_z_scores.sb,
            final_z_scores.cs,
            final_z_scores.k,
            final_z_scores.avg,
            final_z_scores."1b",
            final_z_scores."2b",
            final_z_scores."3b",
            final_z_scores.ab,
            final_z_scores.bb,
            final_z_scores.cyc,
            final_z_scores.gidp,
            final_z_scores.gp,
            final_z_scores.h,
            final_z_scores.hbp,
            final_z_scores.obp,
            final_z_scores.ops,
            final_z_scores.pa,
            final_z_scores.sf,
            final_z_scores.sh,
            final_z_scores.slg,
            final_z_scores.tb,
            final_z_scores.xbh,
            final_z_scores.mu_pa_stat,
            final_z_scores.sd_pa,
            final_z_scores.mu_gp,
            final_z_scores.sd_gp,
            final_z_scores.mu_ab,
            final_z_scores.sd_ab,
            final_z_scores.mu_h,
            final_z_scores.sd_h,
            final_z_scores.mu_hr,
            final_z_scores.sd_hr,
            final_z_scores.mu_r,
            final_z_scores.sd_r,
            final_z_scores.mu_rbi,
            final_z_scores.sd_rbi,
            final_z_scores.mu_sb,
            final_z_scores.sd_sb,
            final_z_scores.mu_k,
            final_z_scores.sd_k,
            final_z_scores.mu_cs,
            final_z_scores.sd_cs,
            final_z_scores.mu_gidp,
            final_z_scores.sd_gidp,
            final_z_scores.w_mu_avg,
            final_z_scores.w_mu_obp,
            final_z_scores.w_mu_slg,
            final_z_scores.w_mu_ops,
            final_z_scores.w_sd_avg,
            final_z_scores.w_sd_obp,
            final_z_scores.w_sd_slg,
            final_z_scores.w_sd_ops,
            final_z_scores.damping,
            final_z_scores.z_gp,
            final_z_scores.z_pa,
            final_z_scores.z_h,
            final_z_scores.z_hr,
            final_z_scores.z_r,
            final_z_scores.z_rbi,
            final_z_scores.z_sb,
            final_z_scores.z_k,
            final_z_scores.z_cs,
            final_z_scores.z_gidp,
            final_z_scores.z_avg,
            final_z_scores.z_obp,
            final_z_scores.z_slg,
            final_z_scores.z_ops,
            COALESCE(final_z_scores.z_gp, 0::numeric) + COALESCE(final_z_scores.z_pa, 0::numeric) + COALESCE(final_z_scores.z_h, 0::numeric) + COALESCE(final_z_scores.z_hr, 0::numeric) + COALESCE(final_z_scores.z_r, 0::numeric) + COALESCE(final_z_scores.z_rbi, 0::numeric) + COALESCE(final_z_scores.z_sb, 0::numeric) + COALESCE(final_z_scores.z_k, 0::numeric) + COALESCE(final_z_scores.z_cs, 0::numeric) + COALESCE(final_z_scores.z_gidp, 0::numeric) + COALESCE(final_z_scores.z_avg, 0::numeric) + COALESCE(final_z_scores.z_obp, 0::numeric) + COALESCE(final_z_scores.z_slg, 0::numeric) + COALESCE(final_z_scores.z_ops, 0::numeric) AS z_total_sum,
                CASE final_z_scores.time_window
                    WHEN 'Today'::text THEN 1
                    WHEN 'Yesterday'::text THEN 2
                    WHEN 'Last 7 Days'::text THEN 3
                    WHEN 'Last 14 Days'::text THEN 4
                    WHEN 'Last 30 Days'::text THEN 5
                    WHEN '2026 Season'::text THEN 6
                    WHEN '2026 Spring Training'::text THEN 7
                    WHEN '2025 Season'::text THEN 8
                    ELSE 99
                END AS time_sort
           FROM final_z_scores
        ), extra AS (
         SELECT b.player_id, b.time_window,
        CASE WHEN COALESCE(b.sd_ab, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."ab"::numeric - b.mu_ab) / b.sd_ab END AS "z_ab",
        CASE WHEN COALESCE(b.sd_b1, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."1b"::numeric - b.mu_b1) / b.sd_b1 END AS "z_1b",
        CASE WHEN COALESCE(b.sd_b2, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."2b"::numeric - b.mu_b2) / b.sd_b2 END AS "z_2b",
        CASE WHEN COALESCE(b.sd_b3, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."3b"::numeric - b.mu_b3) / b.sd_b3 END AS "z_3b",
        CASE WHEN COALESCE(b.sd_xbh, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."xbh"::numeric - b.mu_xbh) / b.sd_xbh END AS "z_xbh",
        CASE WHEN COALESCE(b.sd_tb, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."tb"::numeric - b.mu_tb) / b.sd_tb END AS "z_tb",
        CASE WHEN COALESCE(b.sd_bb, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."bb"::numeric - b.mu_bb) / b.sd_bb END AS "z_bb",
        CASE WHEN COALESCE(b.sd_hbp, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."hbp"::numeric - b.mu_hbp) / b.sd_hbp END AS "z_hbp",
        CASE WHEN COALESCE(b.sd_sh, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."sh"::numeric - b.mu_sh) / b.sd_sh END AS "z_sh",
        CASE WHEN COALESCE(b.sd_sf, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."sf"::numeric - b.mu_sf) / b.sd_sf END AS "z_sf",
        CASE WHEN COALESCE(b.sd_cyc, 0::numeric) = 0::numeric THEN 0::numeric
             ELSE (b."cyc"::numeric - b.mu_cyc) / b.sd_cyc END AS "z_cyc"
           FROM (
                 SELECT a.*
                   FROM (
                         SELECT s.player_id, s.time_window,
                                s."ab", s."1b", s."2b", s."3b", s."xbh", s."tb", s."bb", s."hbp", s."sh", s."sf", s."cyc", s."pa",
                                LEAST(1.0, sqrt(s.pa::numeric / NULLIF(avg(s.pa) OVER w, 0::numeric))) AS damping,
            avg(s."ab"::numeric) OVER w AS mu_ab,
            stddev(s."ab"::numeric) OVER w AS sd_ab,
            avg(s."1b"::numeric) OVER w AS mu_b1,
            stddev(s."1b"::numeric) OVER w AS sd_b1,
            avg(s."2b"::numeric) OVER w AS mu_b2,
            stddev(s."2b"::numeric) OVER w AS sd_b2,
            avg(s."3b"::numeric) OVER w AS mu_b3,
            stddev(s."3b"::numeric) OVER w AS sd_b3,
            avg(s."xbh"::numeric) OVER w AS mu_xbh,
            stddev(s."xbh"::numeric) OVER w AS sd_xbh,
            avg(s."tb"::numeric) OVER w AS mu_tb,
            stddev(s."tb"::numeric) OVER w AS sd_tb,
            avg(s."bb"::numeric) OVER w AS mu_bb,
            stddev(s."bb"::numeric) OVER w AS sd_bb,
            avg(s."hbp"::numeric) OVER w AS mu_hbp,
            stddev(s."hbp"::numeric) OVER w AS sd_hbp,
            avg(s."sh"::numeric) OVER w AS mu_sh,
            stddev(s."sh"::numeric) OVER w AS sd_sh,
            avg(s."sf"::numeric) OVER w AS mu_sf,
            stddev(s."sf"::numeric) OVER w AS sd_sf,
            avg(s."cyc"::numeric) OVER w AS mu_cyc,
            stddev(s."cyc"::numeric) OVER w AS sd_cyc
                           FROM source_data s
                          WINDOW w AS (PARTITION BY s.time_window)
                       ) a
                  
                ) b
        )
 SELECT score_summary.player_id,
    score_summary.player_name,
    score_summary.time_window,
    round(score_summary.z_gp, 2) AS z_gp,
    round(score_summary.z_pa, 2) AS z_pa,
    round(score_summary.z_h, 2) AS z_h,
    round(score_summary.z_hr, 2) AS z_hr,
    round(score_summary.z_r, 2) AS z_r,
    round(score_summary.z_rbi, 2) AS z_rbi,
    round(score_summary.z_sb, 2) AS z_sb,
    round(score_summary.z_k, 2) AS z_k,
    round(score_summary.z_cs, 2) AS z_cs,
    round(score_summary.z_gidp, 2) AS z_gidp,
    round(score_summary.z_avg, 2) AS z_avg,
    round(score_summary.z_obp, 2) AS z_obp,
    round(score_summary.z_slg, 2) AS z_slg,
    round(score_summary.z_ops, 2) AS z_ops,
    round(50.0 + score_summary.z_total_sum * 10.0, 1) AS total_rating,
    round(ex."z_ab", 2) AS "z_ab",
    round(ex."z_1b", 2) AS "z_1b",
    round(ex."z_2b", 2) AS "z_2b",
    round(ex."z_3b", 2) AS "z_3b",
    round(ex."z_xbh", 2) AS "z_xbh",
    round(ex."z_tb", 2) AS "z_tb",
    round(ex."z_bb", 2) AS "z_bb",
    round(ex."z_hbp", 2) AS "z_hbp",
    round(ex."z_sh", 2) AS "z_sh",
    round(ex."z_sf", 2) AS "z_sf",
    round(ex."z_cyc", 2) AS "z_cyc"
   FROM score_summary
   LEFT JOIN extra ex ON ex.player_id = score_summary.player_id AND ex.time_window = score_summary.time_window
  ORDER BY score_summary.time_sort, (round(50.0 + score_summary.z_total_sum * 10.0, 1)) DESC;
