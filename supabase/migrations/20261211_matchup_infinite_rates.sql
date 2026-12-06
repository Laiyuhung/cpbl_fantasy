-- 對戰勝負判定：0 局但有失分（或被上壘）時，ERA／WHIP／BB/9／H/9 是「無限大」，要判最差。
-- 原本的行為：週統計視圖在 0 局時一律把這些比率算成 0.00，所以
--   · A 隊 0 局掉 1 分、B 隊 0 局沒掉分 → 兩邊 ERA 都是 0.00 → 平手（應該是 B 贏）
--   · A 隊 0 局掉 1 分、B 隊投了 9 局掉 3 分 → A 的 0.00 比 B 的 3.00 好 → A 贏（應該是 B 贏）
-- 修正：只在這種「0 局＋分子大於 0」的情況下，比較時把數值當作 999999（越低越好的項目就是最差）；
--   0 局而且什麼都沒發生（0／0）維持原本的 0.00，不在這份處理範圍。
--   K/BB 的 BB=0 原本就有同樣的處理（999999＝最好），這份不動它。
--   點數制（Head-to-Head Fantasy Points）不套用，因為那邊是「數值 × 權重」直接加總，999999 會把分數炸掉。
-- 兩個函式一起改（update_matchup_scores 算目前比分、archive_matchup_categories 把賽季結束的各項勝負封存），兩邊規則必須一致。
-- 畫面顯示的 INF 在程式端（src/lib/statDisplayFormat.js 的 isInfiniteRate）；封存下來的 999999 也會顯示成 INF。
-- 做法與 20261207 相同：用 pg_get_functiondef 取出、只插入判斷、再 CREATE OR REPLACE。可重複執行（已經改過的會略過）。
-- 改之前的完整定義已備份：C:\Users\laiyu\cpbl_fantasy_notes\backups\drop-2026-suffix\functions\{update_matchup_scores,archive_matchup_categories}.sql

do $$
declare
  d text;
  nd text;
  snippet_a text;
  snippet_b text;
begin
  -- ── update_matchup_scores ─────────────────────────────
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'update_matchup_scores';
  if d is null then raise exception '找不到函式 update_matchup_scores'; end if;
  if d like '%-- INF_RATES%' then
    raise notice 'update_matchup_scores 已經處理過，略過';
  else
    nd := regexp_replace(
      d,
      '(_val_a := COALESCE\(\(_stats_a ->> _col_name\)::NUMERIC, 0\);\s*_val_b := COALESCE\(\(_stats_b ->> _col_name\)::NUMERIC, 0\);)(\s*END IF;)',
      E'\\1\n'
      || E'                -- INF_RATES：0 局但有失分／被上壘 → ERA、WHIP、BB/9、H/9 是無限大，用 999999 代表（越低越好 → 最差）\n'
      || E'                IF _matchup.scoring_type != ''Head-to-Head Fantasy Points'' THEN\n'
      || E'                    IF _outs_a = 0 AND ((_col_name = ''p_era'' AND COALESCE((_stats_a ->> ''p_er'')::NUMERIC, 0) > 0)\n'
      || E'                        OR (_col_name = ''p_whip'' AND COALESCE((_stats_a ->> ''p_bb'')::NUMERIC, 0) + COALESCE((_stats_a ->> ''p_h'')::NUMERIC, 0) > 0)\n'
      || E'                        OR (_col_name = ''p_bb/9'' AND COALESCE((_stats_a ->> ''p_bb'')::NUMERIC, 0) > 0)\n'
      || E'                        OR (_col_name = ''p_h/9'' AND COALESCE((_stats_a ->> ''p_h'')::NUMERIC, 0) > 0)) THEN _val_a := 999999; END IF;\n'
      || E'                    IF _outs_b = 0 AND ((_col_name = ''p_era'' AND COALESCE((_stats_b ->> ''p_er'')::NUMERIC, 0) > 0)\n'
      || E'                        OR (_col_name = ''p_whip'' AND COALESCE((_stats_b ->> ''p_bb'')::NUMERIC, 0) + COALESCE((_stats_b ->> ''p_h'')::NUMERIC, 0) > 0)\n'
      || E'                        OR (_col_name = ''p_bb/9'' AND COALESCE((_stats_b ->> ''p_bb'')::NUMERIC, 0) > 0)\n'
      || E'                        OR (_col_name = ''p_h/9'' AND COALESCE((_stats_b ->> ''p_h'')::NUMERIC, 0) > 0)) THEN _val_b := 999999; END IF;\n'
      || E'                END IF;\\2'
    );
    if nd = d then raise exception 'update_matchup_scores 的格式和預期不同，沒有找到要插入的位置，請手動檢查'; end if;
    execute nd;
    raise notice '已更新 update_matchup_scores';
  end if;

  -- ── archive_matchup_categories ────────────────────────
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'archive_matchup_categories';
  if d is null then raise exception '找不到函式 archive_matchup_categories'; end if;
  if d like '%-- INF_RATES%' then
    raise notice 'archive_matchup_categories 已經處理過，略過';
  else
    nd := regexp_replace(
      d,
      '(va := coalesce\(\(stats_a ->> col\)::numeric, 0\);\s*vb := coalesce\(\(stats_b ->> col\)::numeric, 0\);)(\s*end if;)',
      E'\\1\n'
      || E'        -- INF_RATES：0 局但有失分／被上壘 → 無限大（999999）\n'
      || E'        if not is_fp then\n'
      || E'          if outs_a = 0 and ((col = ''p_era'' and coalesce((stats_a ->> ''p_er'')::numeric, 0) > 0)\n'
      || E'            or (col = ''p_whip'' and coalesce((stats_a ->> ''p_bb'')::numeric, 0) + coalesce((stats_a ->> ''p_h'')::numeric, 0) > 0)\n'
      || E'            or (col = ''p_bb/9'' and coalesce((stats_a ->> ''p_bb'')::numeric, 0) > 0)\n'
      || E'            or (col = ''p_h/9'' and coalesce((stats_a ->> ''p_h'')::numeric, 0) > 0)) then va := 999999; end if;\n'
      || E'          if outs_b = 0 and ((col = ''p_era'' and coalesce((stats_b ->> ''p_er'')::numeric, 0) > 0)\n'
      || E'            or (col = ''p_whip'' and coalesce((stats_b ->> ''p_bb'')::numeric, 0) + coalesce((stats_b ->> ''p_h'')::numeric, 0) > 0)\n'
      || E'            or (col = ''p_bb/9'' and coalesce((stats_b ->> ''p_bb'')::numeric, 0) > 0)\n'
      || E'            or (col = ''p_h/9'' and coalesce((stats_b ->> ''p_h'')::numeric, 0) > 0)) then vb := 999999; end if;\n'
      || E'        end if;\\2'
    );
    if nd = d then raise exception 'archive_matchup_categories 的格式和預期不同，沒有找到要插入的位置，請手動檢查'; end if;
    execute nd;
    raise notice '已更新 archive_matchup_categories';
  end if;
end $$;
