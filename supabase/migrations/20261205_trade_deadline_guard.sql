-- 交易截止日：「這天之後不能再交易，包含已經接受的交易也不會履行」。
--   現況（線上函式）：auto_cancel_expired_trades 每天台灣 00:00 把「待處理（pending）」與「已接受（accepted）」的交易，
--   只要今天（台灣日期）已經超過交易截止日，就改成 'auto canceled - deadline past'。這份遷移補三個縫隙：
--   1. process_accepted_trades（每 5 分鐘）自己不檢查截止日：兩個排程同一分鐘（00:00）跑、順序不固定，
--      截止日已過的交易有機會在 00:00～00:05 被履行。→ 每筆 accepted 的交易先檢查截止日，過了就取消。
--   2. auto_cancel_expired_trades 用 TO_DATE(...) 直接轉日期，只要有一個聯盟的截止日字串格式不對，整個函式就會報錯、全部清理都停擺。
--      → 改用 trade_deadline_date()：看不懂的格式當成「沒有截止日」，不報錯。
--   3. 網站 API 以前用伺服器時區判斷截止日當天，和這裡的台灣日期差 8 小時 → 網站端已改成台灣日期（src/lib/tradeDeadline.js）。
--   截止日當天（台灣時間）還可以交易，過了當天 24:00 才算過。
-- 兩個函式以「線上實際的內容」為底，只多了上面說的幾行，其餘（否決、賽程、陣容檢查、執行）完全沒動。可重複執行。

-- 'August 8, 2027' → 2027-08-08；'No trade deadline'、空值、看不懂的格式、不存在的日期 → NULL（沒有截止日）
create or replace function public.trade_deadline_date(p text)
returns date
language plpgsql
immutable
as $$
begin
  if p is null or btrim(p) = '' or lower(btrim(p)) = 'no trade deadline' then return null; end if;
  -- 一定要是「英文月份 日, 四位數年份」。to_date 很寬鬆：'August 8'（少了年份）會變成西元前 1 年、'August 8, 27' 會變成西元 27 年，
  -- 都會被當成「截止日早就過了」而把交易全部取消，所以格式不對的一律當成沒有截止日。
  if p !~ '^[[:space:]]*[A-Za-z]+ [0-9]{1,2}, [0-9]{4}[[:space:]]*$' then return null; end if;
  return to_date(btrim(p), 'FMMonth FMDD, YYYY');
exception when others then
  return null;
end;
$$;

-- 這個聯盟的交易截止日過了嗎？（台灣日期的今天 > 截止日；截止日當天還沒過）
create or replace function public.trade_deadline_passed(p_league_id uuid, p_today date default ((now() at time zone 'Asia/Taipei')::date))
returns boolean
language sql
stable
as $$
  select coalesce(public.trade_deadline_date(ls.trade_end_date) < p_today, false)
  from public.league_settings ls
  where ls.league_id = p_league_id
$$;

CREATE OR REPLACE FUNCTION public.auto_cancel_expired_trades()
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    _today DATE := (NOW() AT TIME ZONE 'Asia/Taipei')::DATE;
BEGIN
    RAISE NOTICE '📅 執行交易大限檢查，今日台灣時間: %', _today;

    UPDATE public.pending_trade pt
    SET status = 'auto canceled - deadline past',
        updated_at = NOW()
    -- 修正點：在 FROM 子句中組合資料，不要在 JOIN ON 裡引用 pt
    FROM public.league_settings ls
    LEFT JOIN (
        SELECT league_id, MAX(week_end) as season_final_date
        FROM public.league_schedule
        GROUP BY league_id
    ) sch ON ls.league_id = sch.league_id
    WHERE pt.league_id = ls.league_id -- 在這裡將 pt 與其他表連結
      AND pt.status IN ('pending', 'accepted')
      AND (
          -- 條件 1：超過交易大限
          (
              public.trade_deadline_date(ls.trade_end_date) IS NOT NULL
              AND _today > public.trade_deadline_date(ls.trade_end_date)
          )
          OR 
          -- 條件 2：賽季完整結束隔天
          (
              sch.season_final_date IS NOT NULL 
              AND _today > sch.season_final_date
          )
      );

    IF NOT FOUND THEN
        RAISE NOTICE '✅ 沒有發現需要自動取消的交易。';
    ELSE
        RAISE NOTICE '已成功清理過期交易。';
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.process_accepted_trades()
 RETURNS void
 LANGUAGE plpgsql
AS $function$DECLARE
    _trade RECORD;
    _today DATE := (NOW() AT TIME ZONE 'Asia/Taipei')::DATE;
    _now_ts TIMESTAMPTZ := NOW(); -- 目前 UTC 時間（比較時會自動轉時區）
    _ref_date DATE;
    _season_end DATE;
    _total_members INT;
    _veto_count INT;
    _reject_threshold NUMERIC;
    _trade_group_id UUID;
    
    -- 檢查結果變數
    _m1_ok BOOLEAN; _m2_ok BOOLEAN;
BEGIN
    FOR _trade IN SELECT * FROM public.pending_trade WHERE status = 'accepted'
    LOOP
        -- 0. 交易截止日已過（台灣日期）：已經接受的交易也不會履行，直接取消（和 auto_cancel_expired_trades 同一個狀態）。
        --    每天 00:00 的 auto_cancel_expired_trades 本來就會清，但兩個排程可能在同一分鐘跑、順序不固定，這裡再擋一次。
        IF public.trade_deadline_passed(_trade.league_id, _today) THEN
            UPDATE public.pending_trade SET status = 'auto canceled - deadline past', updated_at = NOW() WHERE id = _trade.id;
            RAISE NOTICE '交易 % 已超過交易截止日，不履行。', _trade.id;
            CONTINUE;
        END IF;

        -- 1. 基礎資料準備
        SELECT MAX(week_end) INTO _season_end FROM public.league_schedule WHERE league_id = _trade.league_id;
        _veto_count := cardinality(_trade.veto_votes);
        
        -- 決定參考日期 (季前 Fallback 邏輯)
        SELECT COALESCE(
            (SELECT game_date FROM public.league_roster_positions WHERE league_id = _trade.league_id AND game_date = _today LIMIT 1),
            (SELECT MIN(game_date) FROM public.league_roster_positions WHERE league_id = _trade.league_id)
        ) INTO _ref_date;

        -- ==========================================================
        -- 第一部分：VETO (否決) 檢查
        -- ==========================================================
        IF _trade.trade_review = 'League votes' THEN
            SELECT COUNT(*) INTO _total_members FROM public.league_members WHERE league_id = _trade.league_id;
            _reject_threshold := _total_members * (NULLIF(regexp_replace(_trade.trade_reject_percentage, '[^0-9.]', '', 'g'), '')::NUMERIC / 100.0);
            IF _veto_count >= _reject_threshold THEN
                UPDATE public.pending_trade SET status = 'vetoed', updated_at = NOW() WHERE id = _trade.id;
                CONTINUE;
            END IF;
        END IF;

        -- ==========================================================
        -- 第二部分：核心條件檢查 (時間、賽程、陣容)
        -- ==========================================================
        IF _trade.process_at IS NOT NULL AND _now_ts >= _trade.process_at THEN

            -- 【核心檢查：賽程檢查】
            -- 檢查交易雙方球員中，是否有人當天比賽已經開始
            IF EXISTS (
                SELECT 1 
                FROM public.player_list p
                JOIN public.cpbl_schedule_2026 s ON (p.team = s.home OR p.team = s.away)
                WHERE p.player_id = ANY(_trade.initiator_player_ids || _trade.recipient_player_ids)
                  AND s.date = _ref_date      -- 鎖定參考日（今天或季前第一天）
                  AND s.is_postponed = FALSE  -- 沒延賽才檢查
                  AND s.major_game = TRUE     -- 🌟【新增】只過濾一軍/主要賽事
                  AND _now_ts >= s.time       -- 現在時間大於等於開賽時間
            ) THEN
                -- 如果有人已經開賽，暫緩執行，直接跳過此交易，等 5 分鐘後下一次 Cron 檢查
                RAISE NOTICE '交易 % 內有球員一軍比賽已開打或進行中，暫緩執行。', _trade.id;
                CONTINUE;
            END IF;

            -- 【陣容檢查 (Dry Run)】
            _m1_ok := public.fn_validate_trade_roster(_trade.league_id, _trade.initiator_manager_id, _ref_date, _trade.initiator_player_ids, _trade.recipient_player_ids);
            _m2_ok := public.fn_validate_trade_roster(_trade.league_id, _trade.recipient_manager_id, _ref_date, _trade.recipient_player_ids, _trade.initiator_player_ids);

            IF NOT (_m1_ok AND _m2_ok) THEN
                UPDATE public.pending_trade SET status = 'cancelled - roster limit exceeded', updated_at = NOW() WHERE id = _trade.id;
                RAISE NOTICE '交易 % 因為陣容超標被攔截。', _trade.id;
                CONTINUE;
            END IF;

            -- ==========================================================
            -- 第三部分：正式執行 (Execution)
            -- ==========================================================
            _trade_group_id := gen_random_uuid();
            
            -- 1. 更新球員所有權
            UPDATE public.league_player_ownership SET manager_id = _trade.recipient_manager_id, acquired_at = NOW() 
            WHERE league_id = _trade.league_id AND player_id = ANY(_trade.initiator_player_ids);
            
            UPDATE public.league_player_ownership SET manager_id = _trade.initiator_manager_id, acquired_at = NOW() 
            WHERE league_id = _trade.league_id AND player_id = ANY(_trade.recipient_player_ids);

            -- 2. 寫入交易紀錄 (Transactions 2026)
            INSERT INTO public.transactions_2026 (league_id, manager_id, player_id, transaction_type, trade_group_id)
            SELECT _trade.league_id, _trade.recipient_manager_id, unnest(_trade.initiator_player_ids), 'TRADE', _trade_group_id
            UNION ALL
            SELECT _trade.league_id, _trade.initiator_manager_id, unnest(_trade.recipient_player_ids), 'TRADE', _trade_group_id;

            -- 3. Roster 全量更新 (從參考日到季末)
            PERFORM public.fn_sync_roster_after_trade(_trade.league_id, _trade.initiator_manager_id, _trade.recipient_manager_id, _trade.initiator_player_ids, _ref_date, _season_end);
            PERFORM public.fn_sync_roster_after_trade(_trade.league_id, _trade.recipient_manager_id, _trade.initiator_manager_id, _trade.recipient_player_ids, _ref_date, _season_end);

            -- 4. 結案
            UPDATE public.pending_trade SET status = 'processed', updated_at = NOW() WHERE id = _trade.id;
            RAISE NOTICE '交易 % 已成功執行。', _trade.id;
        END IF;
    END LOOP;
END;$function$;

-- 輔助函式只給資料庫內部（排程、其他函式）用，不開放給前端角色
revoke all on function public.trade_deadline_date(text) from public, anon, authenticated;
revoke all on function public.trade_deadline_passed(uuid, date) from public, anon, authenticated;
grant execute on function public.trade_deadline_date(text) to service_role;
grant execute on function public.trade_deadline_passed(uuid, date) to service_role;

notify pgrst, 'reload schema';
