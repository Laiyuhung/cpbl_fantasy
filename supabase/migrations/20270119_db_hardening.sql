-- 資料庫加固（對應 GitHub issue #103、#67、#148）。由維護者在 Supabase SQL Editor 執行（單一交易）。還原：rollback_db_hardening.sql
--   1) process_accepted_trades()：執行交易前再確認一次「名單裡每位球員都還屬於原本提案的那一方」，不符整筆標為
--      'cancelled - ownership changed'（不執行）；兩個轉移所有權的 UPDATE 也各加上 manager_id 條件。其他邏輯一字不改。
--   2) trade_add_veto()：否決票在資料庫裡用 array_append 一次寫入，兩個人同時投票不會互相覆蓋。
--   3) auto_generate_draft_picks()：補上 search_path，避免 SECURITY DEFINER 函式被同名物件劫持。
begin;

-- 0) pending_trade.status 的檢查條件補上兩個狀態：
--    'cancelled - ownership changed'（本次新增）與 'cancelled - Major on NA'（20261220 的函式早就會寫入，但檢查條件一直沒有它，
--    一旦觸發會讓整個排程函式報錯）。
alter table public.pending_trade drop constraint if exists pending_trade_status_check;
alter table public.pending_trade add constraint pending_trade_status_check check (status::text = any (array[
  'pending', 'accepted', 'rejected', 'cancelled', 'processed', 'vetoed',
  'auto canceled - deadline past', 'cancelled - roster limit exceeded',
  'cancelled - Major on NA', 'cancelled - ownership changed']::text[]));

-- 1) 交易執行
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

            -- 【第二道防線：持有人檢查】交易名單裡的每一位球員，現在都必須還屬於原本提案的那一方；
            -- 任何一位不符（API 檢查被繞過、或球員在接受後被丟掉／被別的交易轉走）整筆交易標為已取消，不執行。
            IF (SELECT COUNT(*) FROM public.league_player_ownership o
                 WHERE o.league_id = _trade.league_id AND o.manager_id = _trade.initiator_manager_id
                   AND o.player_id = ANY(_trade.initiator_player_ids)) <> COALESCE(cardinality(_trade.initiator_player_ids), 0)
               OR (SELECT COUNT(*) FROM public.league_player_ownership o
                    WHERE o.league_id = _trade.league_id AND o.manager_id = _trade.recipient_manager_id
                      AND o.player_id = ANY(_trade.recipient_player_ids)) <> COALESCE(cardinality(_trade.recipient_player_ids), 0)
            THEN
                UPDATE public.pending_trade SET status = 'cancelled - ownership changed', updated_at = NOW() WHERE id = _trade.id;
                RAISE NOTICE '交易 % 的球員持有人已改變，取消。', _trade.id;
                CONTINUE;
            END IF;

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
            WHERE league_id = _trade.league_id AND player_id = ANY(_trade.initiator_player_ids) AND manager_id = _trade.initiator_manager_id;
            
            UPDATE public.league_player_ownership SET manager_id = _trade.initiator_manager_id, acquired_at = NOW() 
            WHERE league_id = _trade.league_id AND player_id = ANY(_trade.recipient_player_ids) AND manager_id = _trade.recipient_manager_id;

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

-- 2) 否決票原子寫入：只在「還是 accepted、而且這個人還沒投過」時加一票；回傳加完之後的票數陣列，沒加成回傳 null
create or replace function public.trade_add_veto(p_trade uuid, p_manager uuid)
returns uuid[]
language sql
set search_path = public, pg_temp
as $$
  update public.pending_trade
     set veto_votes = array_append(coalesce(veto_votes, '{}'::uuid[]), p_manager), updated_at = now()
   where id = p_trade and status = 'accepted' and not (p_manager = any(coalesce(veto_votes, '{}'::uuid[])))
  returning veto_votes;
$$;
revoke all on function public.trade_add_veto(uuid, uuid) from public, anon, authenticated;
grant execute on function public.trade_add_veto(uuid, uuid) to service_role;

-- 3) SECURITY DEFINER 函式補上 search_path
alter function public.auto_generate_draft_picks() set search_path = public, pg_temp;

notify pgrst, 'reload schema';
commit;
