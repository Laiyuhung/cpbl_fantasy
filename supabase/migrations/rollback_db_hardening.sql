-- 還原 20270119_db_hardening.sql
begin;
-- 先把新狀態的交易改回一般的已取消，才能還原檢查條件
update public.pending_trade set status = 'cancelled' where status in ('cancelled - ownership changed', 'cancelled - Major on NA');
alter table public.pending_trade drop constraint if exists pending_trade_status_check;
alter table public.pending_trade add constraint pending_trade_status_check check (status::text = any (array[
  'pending', 'accepted', 'rejected', 'cancelled', 'processed', 'vetoed',
  'auto canceled - deadline past', 'cancelled - roster limit exceeded']::text[]));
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
                JOIN public.cpbl_schedule s ON (p.team = s.home OR p.team = s.away)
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

            -- [MAJOR_ON_NA_CHECK_BEGIN]
            IF EXISTS (
                SELECT 1
                FROM public.league_roster_positions r
                JOIN public.real_life_player_status s ON s.player_id = r.player_id
                WHERE r.league_id = _trade.league_id
                  AND r.manager_id IN (_trade.initiator_manager_id, _trade.recipient_manager_id)
                  AND r.game_date = _ref_date
                  AND r.position = 'NA'
                  AND s.status = 'MAJOR'
            ) THEN
                UPDATE public.pending_trade SET status = 'cancelled - Major on NA', updated_at = NOW() WHERE id = _trade.id;
                RAISE NOTICE '交易 % 因為交易一方陣容有一軍球員放在 NA 格，不執行。', _trade.id;
                CONTINUE;
            END IF;
            -- [MAJOR_ON_NA_CHECK_END]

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
            INSERT INTO public.transactions (league_id, manager_id, player_id, transaction_type, trade_group_id)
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

drop function if exists public.trade_add_veto(uuid, uuid);
alter function public.auto_generate_draft_picks() reset search_path;
notify pgrst, 'reload schema';
commit;
