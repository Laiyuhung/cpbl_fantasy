-- #452：「管理員審核」模式的交易否決。
--
-- 維護者決定的行為：審核方式為「管理員審核」時，只有 Commissioner（不含 Co-Commissioner）可以否決；
-- 管理員一否決就立即取消（應用程式 vetoTrade 會把 accepted 的交易改成 vetoed）；沒否決就在審核期結束時照常成立。
-- 「聯盟投票」與「不審核」不變。
--
-- 這份 migration 只改一個地方：process_accepted_trades() 在履行一筆交易之前，先鎖住這筆交易並重新確認狀態仍是 accepted。
-- 原本外層迴圈讀的是迴圈開始時的快照，管理員剛好在「讀取之後、履行之前」否決，排程仍會把它履行並把狀態寫成 processed，
-- 否決就被蓋掉。加上這一步後：否決先到 → 排程略過；排程先到 → 否決端的 UPDATE（where status = 'accepted'）等到這一輪結束，
-- 看到已是 processed 而回 409。除此之外函式與 20270136_waiver_trade_settlement.sql 的版本一字不差。
--
-- 沒有套用這份 migration 之前，管理員否決仍然有效（應用程式端是條件式 UPDATE），只是保留一個很小的時間差風險。
-- 可重複執行。還原：supabase/rollbacks/rollback_commissioner_veto.sql（還原成 20270136 的版本）。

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
    _n1 INT; _n2 INT;

    -- 檢查結果變數
    _m1_ok BOOLEAN; _m2_ok BOOLEAN;
BEGIN
    FOR _trade IN SELECT * FROM public.pending_trade WHERE status = 'accepted'
    LOOP
      -- #206：每筆交易一個子交易；一筆出錯只取消／跳過它自己，不會把同一輪其他交易一起回滾。
      BEGIN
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

            -- #215：先鎖雙方的「玩家陣容鎖」（固定依 manager_id 排序，避免兩筆交易互相等待），
            -- 和 roster_move / add_drop_player / Waiver 履行共用同一把鎖。
            PERFORM pg_advisory_xact_lock(hashtextextended('roster:' || _trade.league_id::text || ':' || LEAST(_trade.initiator_manager_id, _trade.recipient_manager_id)::text, 0));
            PERFORM pg_advisory_xact_lock(hashtextextended('roster:' || _trade.league_id::text || ':' || GREATEST(_trade.initiator_manager_id, _trade.recipient_manager_id)::text, 0));

            -- #452：管理員在「管理員審核」模式下可以立即否決。外層迴圈是在更早的時間點讀的快照，這裡鎖住這筆交易並重新確認
            --       仍是 accepted：已被否決（或被別的流程改成其他狀態）就不再履行；否決端的 UPDATE 也會等到這一輪結束再判斷。
            PERFORM 1 FROM public.pending_trade WHERE id = _trade.id AND status = 'accepted' FOR UPDATE;
            IF NOT FOUND THEN
                RAISE NOTICE '交易 % 的狀態已經改變（例如被管理員否決），不履行。', _trade.id;
                CONTINUE;
            END IF;

            -- #206：把這筆交易牽涉的持有列鎖住（FOR UPDATE），檢查到寫入之間不會被別的流程改走。
            PERFORM 1 FROM public.league_player_ownership o
             WHERE o.league_id = _trade.league_id
               AND o.player_id = ANY(COALESCE(_trade.initiator_player_ids, '{}') || COALESCE(_trade.recipient_player_ids, '{}'))
             ORDER BY o.player_id
               FOR UPDATE;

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
            GET DIAGNOSTICS _n1 = ROW_COUNT;

            UPDATE public.league_player_ownership SET manager_id = _trade.initiator_manager_id, acquired_at = NOW()
            WHERE league_id = _trade.league_id AND player_id = ANY(_trade.recipient_player_ids) AND manager_id = _trade.recipient_manager_id;
            GET DIAGNOSTICS _n2 = ROW_COUNT;

            -- #206：實際改到的列數必須等於名單人數，否則整筆回滾（交給下方 EXCEPTION 取消這筆交易）
            IF _n1 <> COALESCE(cardinality(_trade.initiator_player_ids), 0) OR _n2 <> COALESCE(cardinality(_trade.recipient_player_ids), 0) THEN
                RAISE EXCEPTION 'ownership_changed';
            END IF;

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

      EXCEPTION WHEN OTHERS THEN
        -- 子交易已回滾：這筆交易的所有寫入都沒發生。持有人變了就取消；其他錯誤保留 accepted，下次排程重試。
        IF SQLERRM = 'ownership_changed' THEN
            UPDATE public.pending_trade SET status = 'cancelled - ownership changed', updated_at = NOW() WHERE id = _trade.id;
            RAISE NOTICE '交易 % 履行時持有人已改變，取消。', _trade.id;
        ELSE
            RAISE WARNING '[process_accepted_trades] 交易 % 處理失敗，保留待下次重試：%', _trade.id, SQLERRM;
        END IF;
      END;
    END LOOP;
END;$function$
;

insert into public.schema_migrations (version) values ('20270165_commissioner_veto') on conflict do nothing;
