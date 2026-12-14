-- 每週 Add 次數的區間改以異動週為準（#220）
-- 規則：今天落在 schedule_week（kind='add'）哪一個異動週，就只數那一段的 ADD／WAIVER ADD，上限就是聯盟設定的次數，不乘倍數。
-- 找不到異動週（2026 舊賽季）維持舊算法。JS 端（直接加人、名單頁剩餘次數）改讀同一張表（src/lib/server/addWindow.js）。
-- 需要先套用 20270136（本檔重新定義其中的 process_daily_waivers）。可用 rollbacks/rollback_acquisition_window.sql 還原。

create or replace function public.acquisition_window(p_date date)
returns table (win_start date, win_end date)
language sql
stable
set search_path = public
as $$
  select week_start, week_end from schedule_week
   where kind = 'add' and p_date between week_start and week_end
   order by season desc
   limit 1;
$$;

CREATE OR REPLACE FUNCTION public.process_daily_waivers()
 RETURNS void
 LANGUAGE plpgsql
AS $function$DECLARE
    -- 定義變數
    _now_taipei TIMESTAMP;     -- 台北當前標準時間 (TIMESTAMP，不帶時區以利乾淨比對)
    _today DATE;               -- 台北當天日期

    _calc_date DATE;
    _season_start DATE;
    _season_end DATE;
    _roster_insert_start DATE;
    _now_ts TIMESTAMP WITH TIME ZONE; -- 標準 UTC 時間戳記，供寫入 updated_at

    _priorities RECORD;    -- 外層：玩家順序
    _rec RECORD;           -- 內層：申請單順序
    _manager_id UUID;
    _league_id UUID;
    _new_rank INT;

    _is_trade_locked BOOLEAN;
    _trade_group_id UUID;

    _settings RECORD;
    _roster_json JSONB;
    _limit_na_slots INT;
    _limit_total_roster INT;
    _limit_active_roster INT;
    _limit_total_foreigner INT;
    _limit_active_foreigner INT;
    _allow_na_setting TEXT;

    _waiver_setting_days INT;
    _drop_off_waiver_date DATE;

    _add_player_identity TEXT;
    _add_player_real_status public.enum_cpbl_status;
    _target_position TEXT;

    _current_na_usage INT;
    _sim_total_count INT;
    _sim_active_count INT;
    _sim_total_foreigner INT;
    _sim_active_foreigner INT;

    -- Add Limit 相關變數
    _max_per_week_str TEXT;
    _limit_weekly_adds INT := 0;
    _multiplier INT := 1;
    _current_weekly_adds INT := 0;
    _week_start_date DATE;
    _week_end_date DATE;
    _first_week_start DATE;
    _is_pre_season BOOLEAN := FALSE;
    _is_off_season BOOLEAN := FALSE;
    _failed_prev TEXT;
    _aw_start DATE;
    _aw_end DATE;

BEGIN
    -- 【關鍵修正】強制定義台北時間基準面，完全切斷 Supabase 的 UTC 干擾
    _now_ts := NOW();
    _now_taipei := NOW() AT TIME ZONE 'Asia/Taipei';
    _today := _now_taipei::DATE;

    RAISE NOTICE '📅 [Waiver Start] 開始處理台北時間: %, 伺服器時間: %', _now_taipei, _now_ts;

    -- 【新增】記錄「處理當下」的 Waiver 順位：今天要處理的 pending 申請，先把玩家目前的 waiver_priority.rank 寫進 waiver_rank。
    -- 之後申請變成 Success／Fail 時，這個欄位就停在處理當時的順位（waiver_priority 會在成功後被改到最後，事後查不回來）。
    -- 同一天會跑好幾輪（每位玩家每輪最多成功一筆）：還沒處理完的 pending 每輪都會用最新順位覆蓋，已處理的不再改。
    UPDATE waiver_claims c SET waiver_rank = wp.rank
    FROM waiver_priority wp
    WHERE c.status = 'pending' AND c.off_waiver = _today
      AND wp.league_id = c.league_id AND wp.manager_id = c.manager_id
      AND c.waiver_rank IS DISTINCT FROM wp.rank;

    -- ========================================================================
    -- 1. 外層迴圈：依照 Waiver Priority (League Rank) 輪流給玩家機會
    -- ========================================================================
    FOR _priorities IN
        SELECT wp.manager_id, wp.league_id, wp.rank
        FROM waiver_priority wp
        WHERE EXISTS (  -- #214：只處理今天真的有 pending 申請的玩家，沒申請的不用進迴圈
            SELECT 1 FROM waiver_claims c
            WHERE c.league_id = wp.league_id AND c.manager_id = wp.manager_id
              AND c.status = 'pending' AND c.off_waiver = _today)
        ORDER BY wp.league_id, wp.rank ASC
    LOOP
        _manager_id := _priorities.manager_id;
        _league_id := _priorities.league_id;

        -- #214：每位玩家獨立一個子交易；某人的資料出錯只會跳過他，不會讓整個聯盟（或全站）今天的 Waiver 全部回滾。
        BEGIN
        -- #215：和 roster_move / add_drop_player / 交易履行共用同一把「玩家陣容鎖」，避免同時改同一份 roster。
        PERFORM pg_advisory_xact_lock(hashtextextended('roster:' || _league_id::text || ':' || _manager_id::text, 0));

        -- ========================================================================
        -- 2. 內層迴圈：嘗試該玩家當天所有 Pending 的申請 (依 Personal Priority 排序)
        -- ========================================================================
        FOR _rec IN
            SELECT * FROM waiver_claims
            WHERE status = 'pending'
              AND manager_id = _manager_id
              AND league_id = _league_id
              AND off_waiver = _today  -- 解凍日就是今天
            ORDER BY personal_priority ASC
        LOOP

            -- 3. 基礎日期判定
            SELECT MIN(week_start), MAX(week_end) INTO _season_start, _season_end
            FROM league_schedule WHERE league_id = _league_id;

            -- Fallback 修正：若找不到賽程，以今天台北日期為準，不亂退回歷史
            IF _season_start IS NULL THEN
                _season_start := _today;
                _season_end := _today;
            END IF;

            IF _today < _season_start THEN
                _roster_insert_start := _season_start;
                _calc_date := _season_start;
            ELSIF _today > _season_end THEN
                _roster_insert_start := NULL;
                _calc_date := _season_end;
            ELSE
                _roster_insert_start := _today;
                _calc_date := _today;
            END IF;

            -- ELIMINATED_CHECK：聯盟鎖定淘汰隊伍（lock_eliminated_teams = Yes）且這位玩家已被淘汰 → 申請不成立
            IF EXISTS (
                SELECT 1 FROM league_settings ls
                JOIN league_playoff_eliminated e ON e.league_id = ls.league_id
                WHERE ls.league_id = _league_id AND lower(ls.lock_eliminated_teams) = 'yes'
                  AND e.manager_id = _manager_id AND e.eliminated = TRUE
            ) THEN
                UPDATE waiver_claims SET status = 'Fail (Eliminated)', updated_at = _now_ts WHERE id = _rec.id;
                CONTINUE;
            END IF;

            -- 3.4 【新增】一軍球員放在 NA 格：該玩家的陣容不合規，當天所有 Waiver 申請一律不成立
            --     （NA 格只能放非一軍球員；球員升上一軍後要先移出 NA，才能 Waiver）。每一筆申請都標失敗，不影響其他玩家。
            IF EXISTS (
                SELECT 1
                FROM league_roster_positions r
                JOIN real_life_player_status s ON s.player_id = r.player_id
                WHERE r.league_id = _league_id AND r.manager_id = _manager_id
                  AND r.game_date = _calc_date AND r.position = 'NA'
                  AND s.status = 'MAJOR'
            ) THEN
                UPDATE waiver_claims SET status = 'Fail (Major on NA)', updated_at = _now_ts WHERE id = _rec.id;
                CONTINUE;
            END IF;

            -- 3.5 【新增防禦：開賽檢查】如果要加選的球員，他今天的比賽已經開打了，直接跳過不處理
            IF EXISTS (
                SELECT 1
                FROM public.player_list p
                JOIN public.cpbl_schedule s ON (p.team = s.home OR p.team = s.away)
                WHERE p.player_id = _rec.player_id
                AND s.date = _calc_date
                AND s.is_postponed = FALSE
                -- 【關鍵修正】兩邊都使用帶有時區的 TIMESTAMPTZ 進行絕對時間比對
                AND NOW() >= s.time
            ) THEN
                RAISE NOTICE '⚠️ 球員 % 今日比賽已開打，此筆 Waiver 暫緩執行，留待明日或下個週期。', _rec.player_id;
                CONTINUE;
            END IF;

            -- 4. Drop Player 檢查
            IF _rec.drop_player_id IS NOT NULL THEN
                PERFORM 1 FROM league_roster_positions
                WHERE league_id = _league_id AND manager_id = _manager_id
                  AND player_id = _rec.drop_player_id AND game_date = _calc_date;

                IF NOT FOUND THEN
                    UPDATE waiver_claims SET status = 'Fail (Player Not Owned)', updated_at = _now_ts WHERE id = _rec.id;
                    CONTINUE; -- 失敗就嘗試該玩家的下一順位
                END IF;

                SELECT EXISTS (
                    SELECT 1 FROM pending_trade t
                    WHERE t.league_id = _league_id AND t.status IN ('pending', 'accepted')
                      AND (_rec.drop_player_id = ANY(t.initiator_player_ids) OR _rec.drop_player_id = ANY(t.recipient_player_ids))
                ) INTO _is_trade_locked;

                IF _is_trade_locked THEN
                    UPDATE waiver_claims SET status = 'Fail (Player Locked in Trade)', updated_at = _now_ts WHERE id = _rec.id;
                    CONTINUE;
                END IF;
            END IF;

            -- 5. 週加人限制檢查

            -- RESET_PER_CLAIM：旗標與計數每筆申請都要重設，不然前一個聯盟的狀態會帶到下一個聯盟
            _is_pre_season := FALSE; _is_off_season := FALSE; _multiplier := 1; _current_weekly_adds := 0;
            _week_start_date := NULL; _week_end_date := NULL; _first_week_start := NULL;
SELECT * INTO _settings FROM league_settings WHERE league_id = _league_id;
            _roster_json := _settings.roster_positions;
            _allow_na_setting := _settings.allow_injured_to_injury_slot;
            _limit_na_slots := COALESCE((_roster_json ->> 'NA')::INT, (_roster_json ->> 'Minor')::INT, 0); -- NA 格（舊資料的鍵叫 Minor）
            SELECT SUM(value::INT) INTO _limit_total_roster FROM jsonb_each_text(_roster_json);
            _limit_active_roster := _limit_total_roster - _limit_na_slots;
            _limit_total_foreigner := _settings.foreigner_on_team_limit;
            _limit_active_foreigner := _settings.foreigner_active_limit;
            _waiver_setting_days := COALESCE((REGEXP_MATCH(_settings.waiver_players_unfreeze_time, '\d+'))[1]::INT, 0);

            SELECT week_start INTO _first_week_start FROM league_schedule WHERE league_id = _league_id AND week_number = 1;
            IF _today < _first_week_start THEN
                _is_pre_season := TRUE;
            ELSE
                SELECT week_start, week_end INTO _week_start_date, _week_end_date FROM league_schedule
                WHERE league_id = _league_id AND _today BETWEEN week_start AND week_end LIMIT 1;
                IF NOT FOUND THEN
                    _is_off_season := TRUE;
                ELSE
                    -- #220：每週 Add 次數的區間以 schedule_week 的異動週（kind='add'）為準，不乘倍數；
                    -- 找不到異動週（2026 舊賽季）才用舊算法：聯盟自己的那一週＋倍數。
                    SELECT w.win_start, w.win_end INTO _aw_start, _aw_end FROM public.acquisition_window(_today) w;
                    IF FOUND THEN
                        _week_start_date := _aw_start; _week_end_date := _aw_end; _multiplier := 1;
                    ELSE
                        SELECT COUNT(*) INTO _multiplier FROM league_schedule
                        WHERE league_id = _league_id AND week_start >= _week_start_date AND week_start <= _week_end_date;
                    END IF;
                END IF;
            END IF;

            _max_per_week_str := _settings.max_acquisitions_per_week;
            IF _is_pre_season OR _max_per_week_str = 'No maximum' OR _max_per_week_str IS NULL THEN
                _limit_weekly_adds := 999;
            ELSIF _is_off_season THEN
                _limit_weekly_adds := 0;
            ELSE
                _limit_weekly_adds := (_max_per_week_str::INT) * COALESCE(_multiplier, 1);
            END IF;

            -- 【關鍵時區比對修正】使用明確的時區覆蓋，確保週次加人範圍完全封鎖在台北時間 00:00 至 23:59 之間
            IF NOT _is_pre_season AND NOT _is_off_season THEN
                SELECT COUNT(*) INTO _current_weekly_adds FROM transactions
                WHERE league_id = _league_id AND manager_id = _manager_id AND transaction_type IN ('ADD', 'WAIVER ADD')
                  AND transaction_time >= (_week_start_date::TEXT || ' 00:00:00 Asia/Taipei')::TIMESTAMPTZ
                  AND transaction_time <= (_week_end_date::TEXT || ' 23:59:59 Asia/Taipei')::TIMESTAMPTZ;
            END IF;

            IF _current_weekly_adds >= _limit_weekly_adds THEN
                UPDATE waiver_claims SET status = 'Fail (Weekly Add Limit)', updated_at = _now_ts WHERE id = _rec.id;
                EXIT; -- 週上限滿了，該玩家今天完全失去資格，跳出內層換下一個玩家
            END IF;

            -- 6. 陣容模擬與判定
            SELECT identity INTO _add_player_identity FROM player_list WHERE player_id = _rec.player_id;
            SELECT status INTO _add_player_real_status FROM real_life_player_status WHERE player_id = _rec.player_id;

            _target_position := 'BN';
            IF _allow_na_setting = 'Yes' AND _limit_na_slots > 0 AND _add_player_real_status IS DISTINCT FROM 'MAJOR' THEN
                SELECT COUNT(*) INTO _current_na_usage FROM league_roster_positions
                WHERE league_id = _league_id AND manager_id = _manager_id AND game_date = _calc_date
                  AND position = 'NA' AND (_rec.drop_player_id IS NULL OR player_id <> _rec.drop_player_id);
                IF _current_na_usage < _limit_na_slots THEN _target_position := 'NA'; END IF;
            END IF;

            WITH current_roster AS (
                SELECT p.identity, r.position FROM league_roster_positions r JOIN player_list p ON r.player_id = p.player_id
                WHERE r.league_id = _league_id AND r.manager_id = _manager_id AND r.game_date = _calc_date
                  AND (_rec.drop_player_id IS NULL OR r.player_id <> _rec.drop_player_id)
            ),
            simulated_roster AS (
                SELECT identity, position FROM current_roster UNION ALL SELECT _add_player_identity, _target_position
            ),
            stats AS (
                SELECT COUNT(*) as total_count, COUNT(*) FILTER (WHERE position <> 'NA') as active_count,
                       COUNT(*) FILTER (WHERE identity = 'foreigner') as total_foreign,
                       COUNT(*) FILTER (WHERE identity = 'foreigner' AND position <> 'NA') as active_foreign
                FROM simulated_roster
            )
            SELECT total_count, active_count, total_foreign, active_foreign
            INTO _sim_total_count, _sim_active_count, _sim_total_foreigner, _sim_active_foreigner FROM stats;

            IF _sim_total_count > _limit_total_roster OR _sim_active_count > _limit_active_roster OR
               _sim_total_foreigner > _limit_total_foreigner OR _sim_active_foreigner > _limit_active_foreigner THEN
                 UPDATE waiver_claims SET status = 'Fail (Roster Limit)', updated_at = _now_ts WHERE id = _rec.id;
                 CONTINUE; -- 陣容滿了，嘗試同玩家的下一順位（可能更換丟棄不同的球員就會通過）
            END IF;

            -- ========================================================================
            -- 7. 執行交易 (Success)
            -- ========================================================================
            _trade_group_id := gen_random_uuid();
            UPDATE waiver_claims SET status = 'Success', updated_at = _now_ts WHERE id = _rec.id;

            -- 執行 DROP 邏輯
            IF _rec.drop_player_id IS NOT NULL THEN
                IF _roster_insert_start IS NOT NULL AND _season_end >= _roster_insert_start THEN
                    DELETE FROM league_roster_positions
                    WHERE league_id = _league_id AND manager_id = _manager_id
                      AND player_id = _rec.drop_player_id AND game_date >= _roster_insert_start AND game_date <= _season_end;
                END IF;

                IF _waiver_setting_days > 0 THEN
                    _drop_off_waiver_date := _today + (_waiver_setting_days + 1);
                    UPDATE league_player_ownership SET manager_id = NULL, status = 'Waiver', off_waiver = _drop_off_waiver_date
                    WHERE league_id = _league_id AND player_id = _rec.drop_player_id;
                ELSE
                    DELETE FROM league_player_ownership WHERE league_id = _league_id AND player_id = _rec.drop_player_id;
                END IF;

                INSERT INTO transactions (league_id, player_id, manager_id, transaction_type, transaction_time, trade_group_id)
                VALUES (_league_id, _rec.drop_player_id, _manager_id, 'WAIVER DROP', _now_ts, _trade_group_id);
            END IF;

            -- 執行 ADD 邏輯
            IF _roster_insert_start IS NOT NULL AND _season_end >= _roster_insert_start THEN
                INSERT INTO league_roster_positions (league_id, manager_id, player_id, game_date, position)
                SELECT _league_id, _manager_id, _rec.player_id, d::date, _target_position
                FROM generate_series(_roster_insert_start, _season_end, '1 day'::interval) as d
                ON CONFLICT (league_id, player_id, game_date) DO UPDATE SET position = EXCLUDED.position, updated_at = _now_ts;
            END IF;

            INSERT INTO league_player_ownership (league_id, player_id, manager_id, status, acquired_at, off_waiver)
            VALUES (_league_id, _rec.player_id, _manager_id, 'On Team', _now_ts, NULL)
            ON CONFLICT (league_id, player_id) DO UPDATE SET manager_id = EXCLUDED.manager_id, status = 'On Team', acquired_at = EXCLUDED.acquired_at, off_waiver = NULL;

            INSERT INTO transactions (league_id, player_id, manager_id, transaction_type, transaction_time, trade_group_id)
            VALUES (_league_id, _rec.player_id, _manager_id, 'WAIVER ADD', _now_ts, _trade_group_id);

            -- 同一聯盟中，其他搶奪同一位球員的 Pending 申請宣告自動失敗
            UPDATE waiver_claims SET status = 'Fail (Low Priority)', updated_at = _now_ts
            WHERE league_id = _league_id AND player_id = _rec.player_id AND status = 'pending' AND id <> _rec.id;

            -- 核心：更新該玩家的 Waiver Priority 順位至世界末端
            SELECT COALESCE(MAX(rank), 0) + 1 INTO _new_rank FROM waiver_priority WHERE league_id = _league_id;
            UPDATE waiver_priority SET rank = _new_rank, updated_at = _now_ts WHERE manager_id = _manager_id AND league_id = _league_id;

            EXIT; -- 🌟 關鍵公平機制：該玩家今天一旦成功搶到一筆，立刻踢出內層，換下一個 Rank 的玩家選。

        END LOOP; -- 內層結束

        EXCEPTION WHEN OTHERS THEN
            RAISE WARNING '[process_daily_waivers] 聯盟 % 玩家 % 處理失敗，已略過：%', _league_id, _manager_id, SQLERRM;
            _failed_prev := COALESCE(current_setting('app.waiver_failed', true), '');
            PERFORM set_config('app.waiver_failed',
                _failed_prev || CASE WHEN _failed_prev = '' THEN '' ELSE ',' END || _league_id::text || ':' || _manager_id::text, true);
        END;
    END LOOP; -- 外層結束

    -- ========================================================================
    -- 8. 最終重新洗牌，緊密壓縮 Rank
    -- ========================================================================
    WITH sorted_ranks AS (
        SELECT league_id, manager_id, ROW_NUMBER() OVER (PARTITION BY league_id ORDER BY rank ASC, updated_at ASC) as new_clean_rank
        FROM waiver_priority
        WHERE league_id IN (SELECT DISTINCT league_id FROM waiver_claims WHERE off_waiver = _today)  -- #214：只整理今天有動靜的聯盟
    )
    UPDATE waiver_priority wp SET rank = sr.new_clean_rank FROM sorted_ranks sr
    WHERE wp.league_id = sr.league_id AND wp.manager_id = sr.manager_id AND wp.rank <> sr.new_clean_rank;

END;$function$;

insert into public.schema_migrations (version) values ('20270139_acquisition_window') on conflict do nothing;
