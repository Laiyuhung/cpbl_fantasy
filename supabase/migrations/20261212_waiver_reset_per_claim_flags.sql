-- process_daily_waivers 的狀態旗標沒有在每筆申請開始時重設，會在「同一次執行」裡把前一個聯盟的狀態帶給下一個聯盟：
--   · _is_pre_season、_is_off_season、_multiplier、_week_start_date／_week_end_date、_current_weekly_adds 都只在函式開頭宣告時給一次初始值，
--     迴圈裡只會把它們設成 TRUE／新值，沒有任何地方設回 FALSE。
--   · 結果：同一次執行先處理到「還沒開季」的聯盟 → _is_pre_season 變 TRUE 且一直是 TRUE → 之後處理到的「賽季中」聯盟
--     被當成季前，每週 Add 上限被當成 999（等於沒有上限）；
--     反過來先處理到「賽季已結束」的聯盟 → _is_off_season 一直是 TRUE → 後面的聯盟全部被判「Fail (Weekly Add Limit)」。
--   · 處理順序是 league_id、rank，所以誰受影響取決於 id 排序；每天同一個時間點（台灣 00:00）會一次處理所有聯盟當天要執行的申請，容易碰到。
-- 修正：每筆申請在「週加人限制檢查」開始前，把這些旗標與計數全部重設。其他邏輯完全不動。
-- 做法：用 pg_get_functiondef 取出、只插入重設那幾行、再 CREATE OR REPLACE；可重複執行（已處理過的略過）。
-- 改之前的完整定義已備份：C:\Users\laiyu\cpbl_fantasy_notes\backups\process_daily_waivers.current.sql

do $$
declare
  d text;
  nd text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'process_daily_waivers';
  if d is null then raise exception '找不到函式 process_daily_waivers'; end if;
  if d like '%-- RESET_PER_CLAIM%' then
    raise notice 'process_daily_waivers 已經處理過，略過';
    return;
  end if;
  nd := regexp_replace(
    d,
    '(--\s*5\.\s*週加人限制檢查\s*)',
    E'\\1\n'
    || E'            -- RESET_PER_CLAIM：旗標與計數每筆申請都要重設，不然前一個聯盟的狀態會帶到下一個聯盟\n'
    || E'            _is_pre_season := FALSE; _is_off_season := FALSE; _multiplier := 1; _current_weekly_adds := 0;\n'
    || E'            _week_start_date := NULL; _week_end_date := NULL; _first_week_start := NULL;\n'
  );
  if nd = d then raise exception '格式和預期不同，沒有找到要插入的位置，請手動檢查'; end if;
  execute nd;
  raise notice '已更新 process_daily_waivers';
end $$;
