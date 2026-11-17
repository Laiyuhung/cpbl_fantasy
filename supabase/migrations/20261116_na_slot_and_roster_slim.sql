-- 2026-11-16 NA 格修正與陣容表瘦身
-- 在 Supabase 後台 SQL Editor 整份貼上執行即可（可重複執行）。
-- 還原用的原始函式在 supabase/dump/functions/ 。

------------------------------------------------------------
-- 1. process_daily_waivers：NA 格數改成「NA 或舊鍵 Minor 擇一」
--    原本只讀 'NA'，但聯盟設定裡的鍵叫 'Minor'，所以一律當成 0 格，
--    waiver 加入的球員永遠進不了 NA 格。
------------------------------------------------------------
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

BEGIN
    -- 【關鍵修正】強制定義台北時間基準面，完全切斷 Supabase 的 UTC 干擾
    _now_ts := NOW(); 
    _now_taipei := NOW() AT TIME ZONE 'Asia/Taipei';
    _today := _now_taipei::DATE;

    RAISE NOTICE '📅 [Waiver Start] 開始處理台北時間: %, 伺服器時間: %', _now_taipei, _now_ts;

    -- ========================================================================
    -- 1. 外層迴圈：依照 Waiver Priority (League Rank) 輪流給玩家機會
    -- ========================================================================
    FOR _priorities IN 
        SELECT manager_id, league_id, rank 
        FROM waiver_priority 
        ORDER BY league_id, rank ASC
    LOOP
        _manager_id := _priorities.manager_id;
        _league_id := _priorities.league_id;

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

            -- 3.5 【新增防禦：開賽檢查】如果要加選的球員，他今天的比賽已經開打了，直接跳過不處理
            IF EXISTS (
                SELECT 1 
                FROM public.player_list p
                JOIN public.cpbl_schedule_2026 s ON (p.team = s.home OR p.team = s.away)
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
                    SELECT COUNT(*) INTO _multiplier FROM league_schedule 
                    WHERE league_id = _league_id AND week_start >= _week_start_date AND week_start <= _week_end_date;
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
                SELECT COUNT(*) INTO _current_weekly_adds FROM transactions_2026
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
                
                INSERT INTO transactions_2026 (league_id, player_id, manager_id, transaction_type, transaction_time, trade_group_id) 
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

            INSERT INTO transactions_2026 (league_id, player_id, manager_id, transaction_type, transaction_time, trade_group_id) 
            VALUES (_league_id, _rec.player_id, _manager_id, 'WAIVER ADD', _now_ts, _trade_group_id);

            -- 同一聯盟中，其他搶奪同一位球員的 Pending 申請宣告自動失敗
            UPDATE waiver_claims SET status = 'Fail (Low Priority)', updated_at = _now_ts
            WHERE league_id = _league_id AND player_id = _rec.player_id AND status = 'pending' AND id <> _rec.id;

            -- 核心：更新該玩家的 Waiver Priority 順位至世界末端
            SELECT COALESCE(MAX(rank), 0) + 1 INTO _new_rank FROM waiver_priority WHERE league_id = _league_id;
            UPDATE waiver_priority SET rank = _new_rank, updated_at = _now_ts WHERE manager_id = _manager_id AND league_id = _league_id;
            
            EXIT; -- 🌟 關鍵公平機制：該玩家今天一旦成功搶到一筆，立刻踢出內層，換下一個 Rank 的玩家選。

        END LOOP; -- 內層結束
    END LOOP; -- 外層結束

    -- ========================================================================
    -- 8. 最終重新洗牌，緊密壓縮 Rank
    -- ========================================================================
    WITH sorted_ranks AS (
        SELECT league_id, manager_id, ROW_NUMBER() OVER (PARTITION BY league_id ORDER BY rank ASC, updated_at ASC) as new_clean_rank
        FROM waiver_priority
    )
    UPDATE waiver_priority wp SET rank = sr.new_clean_rank FROM sorted_ranks sr
    WHERE wp.league_id = sr.league_id AND wp.manager_id = sr.manager_id AND wp.rank <> sr.new_clean_rank;

END;$function$;

------------------------------------------------------------
-- 2. auto_generate_draft_picks：選秀輪數也要排除 'NA' 鍵
--    （之後新建立的聯盟設定鍵會叫 NA）
------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.auto_generate_draft_picks()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$DECLARE
    target_league RECORD;
    manager_ids UUID[];
    total_rounds INT;
    team_count INT;
    r INT; -- loop counter for rounds
    t INT; -- loop counter for teams
    global_pick_count INT;
    current_manager_id UUID;
    pick_duration_seconds INT;
    draft_start_time TIMESTAMPTZ;
    deadline_calc TIMESTAMPTZ;
BEGIN
    -- 1. 迴圈：找出所有符合條件的聯盟
    FOR target_league IN
        SELECT 
            ls.league_id,
            ls.roster_positions,
            ls.live_draft_time,
            ls.live_draft_pick_time
        FROM league_settings ls
        JOIN league_finalized_status lfs ON ls.league_id = lfs.league_id
        WHERE ls.live_draft_time IS NOT NULL
          -- 條件：選秀時間在未來 12 小時內，且尚未過期
          AND ls.live_draft_time <= (NOW() + INTERVAL '12 hours')
          AND ls.live_draft_time > NOW()
          -- 關鍵條件：確保該聯盟還沒有產生過選秀籤表 (避免重複執行重置)
          AND NOT EXISTS (
              SELECT 1 FROM draft_picks dp WHERE dp.league_id = ls.league_id
          )
    LOOP
        -- 2. 計算總輪數 (Total Rounds)
        -- 解析 JSONB，加總所有值，但排除含有 'Minor' 的 key
        SELECT COALESCE(SUM(value::int), 0) INTO total_rounds
        FROM jsonb_each_text(target_league.roster_positions)
        WHERE key NOT LIKE '%Minor%' AND key <> 'NA'; -- NA 格（舊資料的鍵叫 Minor）不算選秀輪數

        -- 3. 獲取成員列表 (Manager IDs)
        -- 這裡預設用 joined_at 排序 (你可以改成用 draft_order 欄位如果有的話)
        SELECT ARRAY_AGG(manager_id ORDER BY joined_at ASC) INTO manager_ids
        FROM league_members 
        WHERE league_id = target_league.league_id;

        team_count := array_length(manager_ids, 1);
        global_pick_count := 1;

        -- 如果沒有成員或輪數，跳過此聯盟
        IF team_count IS NULL OR total_rounds = 0 THEN
            CONTINUE;
        END IF;

        -- 4. 生成選秀籤表 (Snake Draft Logic)
        FOR r IN 1..total_rounds LOOP
            FOR t IN 1..team_count LOOP
                -- S型邏輯：奇數輪正常(1->N)，偶數輪反向(N->1)
                IF r % 2 <> 0 THEN
                    -- 奇數輪：陣列索引從 1 到 N
                    current_manager_id := manager_ids[t];
                ELSE
                    -- 偶數輪：陣列索引從 N 到 1
                    current_manager_id := manager_ids[team_count - t + 1];
                END IF;

                INSERT INTO draft_picks (
                    league_id, 
                    round_number, 
                    pick_number, 
                    manager_id, 
                    is_auto_picked
                ) VALUES (
                    target_league.league_id,
                    r,
                    global_pick_count,
                    current_manager_id,
                    false
                );

                global_pick_count := global_pick_count + 1;
            END LOOP;
        END LOOP;

        -----------------------------------------------------------------------
        -- 【新增】 4a. 生成初始讓渡順位 (Waiver Priority)
        -- 邏輯：第一輪順位倒反。Draft Pick 1 為 Waiver Rank N
        -----------------------------------------------------------------------
        FOR t IN 1..team_count LOOP
            -- manager_ids[1] 是選秀第 1 順位，其 Waiver Rank 應為 team_count (最後)
            -- manager_ids[team_count] 是選秀最後一順位，其 Waiver Rank 應為 1 (最優先)
            INSERT INTO waiver_priority (
                league_id, 
                manager_id, 
                rank
            ) VALUES (
                target_league.league_id,
                manager_ids[t],
                (team_count - t + 1) -- 反轉計算：1->N 變成 N->1
            )
            ON CONFLICT (league_id, manager_id) DO UPDATE 
            SET rank = EXCLUDED.rank, updated_at = NOW();
        END LOOP;
        -----------------------------------------------------------------------

        -- 5. 更新聯盟狀態為 'pre-draft'
        UPDATE league_statuses 
        SET status = 'pre-draft' 
        WHERE league_id = target_league.league_id;

        -- 6. 設定第一順位的 Deadline
        IF target_league.live_draft_time IS NOT NULL AND target_league.live_draft_pick_time IS NOT NULL THEN
            
            -- 解析時間字串 (e.g. "1 Minute", "30 Seconds")
            pick_duration_seconds := 60; -- 預設值
            
            IF target_league.live_draft_pick_time ILIKE '%second%' THEN
                pick_duration_seconds := COALESCE(NULLIF(regexp_replace(target_league.live_draft_pick_time, '[^0-9]', '', 'g'), '')::int, 30);
            ELSIF target_league.live_draft_pick_time ILIKE '%minute%' THEN
                pick_duration_seconds := COALESCE(NULLIF(regexp_replace(target_league.live_draft_pick_time, '[^0-9]', '', 'g'), '')::int, 1) * 60;
            END IF;

            draft_start_time := target_league.live_draft_time;
            deadline_calc := draft_start_time + (pick_duration_seconds || ' seconds')::INTERVAL;

            -- 更新第一順位
            UPDATE draft_picks
            SET deadline = deadline_calc
            WHERE league_id = target_league.league_id
              AND pick_number = 1;
              
        END IF;

        RAISE NOTICE 'Generated draft picks for league %', target_league.league_id;
    END LOOP;
END;$function$;

------------------------------------------------------------
-- 3. league_roster_positions：移除兩個多餘的索引
--    idx_league_roster_positions_league_manager (league_id, manager_id)
--      → 完全被 idx_roster_query_optimized (league_id, manager_id, game_date) 涵蓋
--    idx_roster_update_lookup (league_id, manager_id, player_id, game_date)
--      → 被 uniq_player_daily_position (league_id, player_id, game_date) 涵蓋，
--        多出來的 manager_id 條件只會再過濾極少數資料列
--    合計約 181 MB。
--    還原：CREATE INDEX idx_league_roster_positions_league_manager ON public.league_roster_positions (league_id, manager_id);
--          CREATE INDEX idx_roster_update_lookup ON public.league_roster_positions (league_id, manager_id, player_id, game_date);
------------------------------------------------------------
DROP INDEX IF EXISTS public.idx_league_roster_positions_league_manager;
DROP INDEX IF EXISTS public.idx_roster_update_lookup;

------------------------------------------------------------
-- 4. 排程執行紀錄 cron.job_run_details 已累積 62 MB，只保留 3 天，並每天自動清掉
------------------------------------------------------------
DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days';

SELECT cron.schedule(
  'purge-cron-run-history',
  '20 19 * * *',  -- UTC 19:20 = 台灣時間 03:20
  $$DELETE FROM cron.job_run_details WHERE end_time < now() - interval '3 days'$$
);
