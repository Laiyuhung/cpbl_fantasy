-- 守位資格改成「2026 ＋ 2027 兩個球季的例行賽」取聯集（不再用 2025）。一軍、二軍的例行賽都計入。
--   · 打者：某守位出賽（不同比賽日）≥ 8 場；LF／CF／RF 同時給 OF，1B／3B 給 CI，2B／SS 給 MI；一律另外有 Util
--   · 投手：SP 先發 ≥ 3 場、RP 後援 ≥ 5 場；一律另外有 P
--   · 資料來源：batting_stats / pitching_stats（2027 球季的原始數據也寫在這兩張表，沒有 2027 專用的表）
--   · 例行賽 ＝ 排除春訓：2026 春訓（2026-03-28 以前）、2027 春訓（2027-02-15 ～ 2027-03-25，預設日期，
--     真正的春訓日期確定後請改這份與 20261206_stats_windows_2027.sql 裡的兩個日期，再重跑一次）
--   · is_major 不篩選：true（一軍）與 false（二軍）都算
-- v_batter_positions / v_pitcher_positions 是物化視圖，改定義只能 DROP 後重建，沒有其他物件依賴它們
-- （已查過 pg_depend；函式 draft_roster_layout、refresh_* 是執行時才用名稱查，不受影響）。
-- 重建後權限、唯一索引（CONCURRENTLY 刷新需要）與原本相同。可重複執行。
-- 執行前的原始定義已備份：C:\Users\laiyu\cpbl_fantasy_notes\backups\views\v_*_positions.before-2027.sql

-- ── 打者 ───────────────────────────────────────────────────────────
drop materialized view if exists public.v_batter_positions;
create materialized view public.v_batter_positions as
 WITH raw_games AS (
         SELECT b.player_id,
            TRIM(BOTH FROM pos_item.pos_item) AS pos,
            b.game_date
           FROM batting_stats b,
            LATERAL unnest(string_to_array(b."position", ','::text)) pos_item(pos_item)
          WHERE b."position" IS NOT NULL
            AND b.game_date >= '2026-03-28'::date
            AND NOT (b.game_date BETWEEN '2027-02-15'::date AND '2027-03-25'::date)
        ), counts AS (
         SELECT raw_games.player_id,
            raw_games.pos,
            count(DISTINCT raw_games.game_date) AS games
           FROM raw_games
          WHERE raw_games.pos = ANY (ARRAY['C'::text, '1B'::text, '2B'::text, '3B'::text, 'SS'::text, 'LF'::text, 'CF'::text, 'RF'::text, 'OF'::text])
          GROUP BY raw_games.player_id, raw_games.pos
        ), eligibility AS (
         SELECT counts.player_id, counts.pos FROM counts WHERE counts.games >= 8
        UNION ALL
         SELECT counts.player_id, 'OF'::text FROM counts WHERE counts.games >= 8 AND (counts.pos = ANY (ARRAY['LF'::text, 'CF'::text, 'RF'::text]))
        UNION ALL
         SELECT counts.player_id, 'CI'::text FROM counts WHERE counts.games >= 8 AND (counts.pos = ANY (ARRAY['1B'::text, '3B'::text]))
        UNION ALL
         SELECT counts.player_id, 'MI'::text FROM counts WHERE counts.games >= 8 AND (counts.pos = ANY (ARRAY['2B'::text, 'SS'::text]))
        ), combined_eligibility AS (
         SELECT DISTINCT eligibility.player_id, eligibility.pos FROM eligibility
        )
 SELECT p.player_id,
    concat_ws(', '::text, string_agg(q.pos, ', '::text ORDER BY (
        CASE q.pos
            WHEN 'C'::text THEN 1
            WHEN '1B'::text THEN 2
            WHEN '2B'::text THEN 3
            WHEN '3B'::text THEN 4
            WHEN 'SS'::text THEN 5
            WHEN 'CI'::text THEN 6
            WHEN 'MI'::text THEN 7
            WHEN 'LF'::text THEN 8
            WHEN 'CF'::text THEN 9
            WHEN 'RF'::text THEN 10
            WHEN 'OF'::text THEN 11
            ELSE 99
        END)), 'Util') AS position_list
   FROM player_list p
     LEFT JOIN combined_eligibility q ON p.player_id = q.player_id
  WHERE p.batter_or_pitcher = 'batter'::text AND (q.pos IS NULL OR q.pos <> 'DH'::text)
  GROUP BY p.player_id;

create unique index idx_v_batter_positions_player_id on public.v_batter_positions (player_id);
revoke all on public.v_batter_positions from anon, authenticated;
grant all on public.v_batter_positions to service_role;

-- ── 投手 ───────────────────────────────────────────────────────────
drop materialized view if exists public.v_pitcher_positions;
create materialized view public.v_pitcher_positions as
 WITH reg AS (
         SELECT s.player_id, s."position", s.game_date
           FROM pitching_stats s
          WHERE s.game_date >= '2026-03-28'::date
            AND NOT (s.game_date BETWEEN '2027-02-15'::date AND '2027-03-25'::date)
        ), sp AS (
         SELECT reg.player_id, count(DISTINCT reg.game_date) AS g
           FROM reg WHERE reg."position" ~~ '%SP%'::text
          GROUP BY reg.player_id
        ), rp AS (
         SELECT reg.player_id, count(DISTINCT reg.game_date) AS g
           FROM reg WHERE reg."position" ~~ '%RP%'::text
          GROUP BY reg.player_id
        ), combined_eligibility AS (
         SELECT sp.player_id, 'SP'::text AS pos FROM sp WHERE sp.g >= 3
        UNION
         SELECT rp.player_id, 'RP'::text AS pos FROM rp WHERE rp.g >= 5
        )
 SELECT p.player_id,
    concat_ws(', '::text, string_agg(q.pos, ', '::text ORDER BY (
        CASE q.pos
            WHEN 'SP'::text THEN 1
            WHEN 'RP'::text THEN 2
            ELSE 99
        END)), 'P') AS position_list
   FROM player_list p
     LEFT JOIN combined_eligibility q ON p.player_id = q.player_id
  WHERE p.batter_or_pitcher = 'pitcher'::text
  GROUP BY p.player_id;

create unique index idx_v_pitcher_positions_player_id on public.v_pitcher_positions (player_id);
revoke all on public.v_pitcher_positions from anon, authenticated;
grant all on public.v_pitcher_positions to service_role;

-- ── 重新計算（上面建立時已經算過一次；之後每天 16:30 的排程 daily-standings-and-eligibility-refresh 會再刷新）──
-- 想要馬上手動重算，隨時可以單獨執行：
--   select public.refresh_standings_and_eligibility();
