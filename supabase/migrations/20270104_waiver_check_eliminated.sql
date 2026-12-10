-- Waiver 處理（process_daily_waivers）要多檢查「這位玩家的隊伍是否已被淘汰」。
--   · 規則和網站其他地方一致（src/lib/checkEliminated.js）：聯盟設定 lock_eliminated_teams = 'Yes' 且該玩家在 league_playoff_eliminated（eliminated = true）時，隊伍被鎖定、不能異動。
--   · 被淘汰又鎖定的玩家：當天所有 pending 的申請標「Fail (Eliminated)」，不執行、不影響其他玩家，也不會動到 Waiver 順位。
--   · 放在「一軍球員放 NA」檢查之前（最先判斷）。其他邏輯完全不動。
-- 做法：pg_get_functiondef 取出、只插入檢查區塊、再 execute；可重複執行（已處理過的略過）。
-- 還原：rollback_waiver_check_eliminated.sql

do $$
declare
  d text;
  nd text;
  marker text := '            -- 3.4 【新增】一軍球員放在 NA 格';
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'process_daily_waivers';
  if d is null then raise exception '找不到函式 process_daily_waivers'; end if;
  if d like '%-- ELIMINATED_CHECK%' then
    raise notice 'process_daily_waivers 已經處理過，略過';
    return;
  end if;
  if position(marker in d) = 0 then raise exception '格式和預期不同，沒有找到要插入的位置，請手動檢查'; end if;
  nd := replace(
    d,
    marker,
    E'            -- ELIMINATED_CHECK：聯盟鎖定淘汰隊伍（lock_eliminated_teams = Yes）且這位玩家已被淘汰 → 申請不成立\n'
    || E'            IF EXISTS (\n'
    || E'                SELECT 1 FROM league_settings ls\n'
    || E'                JOIN league_playoff_eliminated e ON e.league_id = ls.league_id\n'
    || E'                WHERE ls.league_id = _league_id AND lower(ls.lock_eliminated_teams) = ''yes''\n'
    || E'                  AND e.manager_id = _manager_id AND e.eliminated = TRUE\n'
    || E'            ) THEN\n'
    || E'                UPDATE waiver_claims SET status = ''Fail (Eliminated)'', updated_at = _now_ts WHERE id = _rec.id;\n'
    || E'                CONTINUE;\n'
    || E'            END IF;\n\n'
    || marker
  );
  execute nd;
  raise notice '已更新 process_daily_waivers';
end $$;
