-- 交易履行（process_accepted_trades）：交易雙方任一方的陣容裡有「一軍球員放在 NA 格」→ 這筆交易不執行，並註明原因
-- 為什麼：NA 格只能放非一軍球員（MAJOR 不行）。球員升上一軍後還佔著 NA 格，陣容就是不合規的；
--   原本陣容檢查（fn_validate_trade_roster）只數活躍人數，NA 格的人不算，所以這種陣容交易照樣成立。
-- 做法：不整個重寫函式（線上版本的表名已被 20261207／20261209 改過），而是讀出線上函式內容，
--   在「陣容檢查 (Dry Run)」之前插入一段檢查（用 MAJOR_ON_NA_CHECK 標記包起來，方便還原、可重複執行）：
--   檢查「參考日」（今天或季前第一天）雙方陣容有沒有 position = 'NA' 且 real_life_player_status.status = 'MAJOR' 的球員，
--   有 → pending_trade.status 改成 'cancelled - Major on NA'（畫面顯示「已取消：陣容有一軍球員放在 NA 格」）並跳過這筆。
--   其餘邏輯（否決、截止日、開賽暫緩、人數檢查、執行）一字不動。
-- 還原：rollback_trade_major_on_na.sql
-- 部署順序：SQL 與網站程式誰先都可以（沒更新的網站遇到新狀態會顯示英文原文）。

do $$
declare
  d  text;
  nd text;
  anchor text := E'            -- 【陣容檢查 (Dry Run)】';
  block text := E'            -- [MAJOR_ON_NA_CHECK_BEGIN]\n'
    || E'            IF EXISTS (\n'
    || E'                SELECT 1\n'
    || E'                FROM public.league_roster_positions r\n'
    || E'                JOIN public.real_life_player_status s ON s.player_id = r.player_id\n'
    || E'                WHERE r.league_id = _trade.league_id\n'
    || E'                  AND r.manager_id IN (_trade.initiator_manager_id, _trade.recipient_manager_id)\n'
    || E'                  AND r.game_date = _ref_date\n'
    || E'                  AND r.position = ''NA''\n'
    || E'                  AND s.status = ''MAJOR''\n'
    || E'            ) THEN\n'
    || E'                UPDATE public.pending_trade SET status = ''cancelled - Major on NA'', updated_at = NOW() WHERE id = _trade.id;\n'
    || E'                RAISE NOTICE ''交易 % 因為交易一方陣容有一軍球員放在 NA 格，不執行。'', _trade.id;\n'
    || E'                CONTINUE;\n'
    || E'            END IF;\n'
    || E'            -- [MAJOR_ON_NA_CHECK_END]\n\n';
begin
  select pg_get_functiondef(p.oid) into d
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'process_accepted_trades';
  if d is null then raise exception '找不到函式 process_accepted_trades'; end if;
  if position('MAJOR_ON_NA_CHECK_BEGIN' in d) > 0 then
    raise notice '已經有一軍放 NA 檢查，略過';
    return;
  end if;
  if position(anchor in d) = 0 then
    raise exception '找不到插入點「陣容檢查 (Dry Run)」，函式內容和預期不同，停止（沒有改任何東西）';
  end if;
  nd := replace(d, anchor, block || anchor);
  execute nd;
  raise notice '已更新 process_accepted_trades';
end $$;
