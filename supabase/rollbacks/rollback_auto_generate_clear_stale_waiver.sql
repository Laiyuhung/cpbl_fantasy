-- 還原 20270176_auto_generate_clear_stale_waiver.sql：可重複執行。
--   · auto_generate_draft_picks 還原成 20270174_auto_generate_order_type.sql 的定義（沒有 4a-0 段，不先清殘留的 Waiver），
--     與該檔的函式本體逐字相同（security definer、search_path = public, pg_temp，授權不變）。
--   · 還原後 #532 的問題會回來（沒有籤表但殘留重疊的 Waiver 列時以 23505 失敗）。

CREATE OR REPLACE FUNCTION public.auto_generate_draft_picks()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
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
            ls.live_draft_pick_time,
            COALESCE(ls.draft_order_type, 'snake') AS draft_order_type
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
        -- 基準（第 1 輪）順序隨機決定（#511：不再依 joined_at，先加入的人不再固定第 1 順位）；與手動產生的隨機基準順序一致
        SELECT ARRAY_AGG(manager_id ORDER BY random()) INTO manager_ids
        FROM league_members 
        WHERE league_id = target_league.league_id;

        team_count := array_length(manager_ids, 1);
        global_pick_count := 1;

        -- 如果沒有成員或輪數，跳過此聯盟
        IF team_count IS NULL OR total_rounds = 0 THEN
            CONTINUE;
        END IF;

        -- 4. 生成選秀籤表（依聯盟的順位方式）
        --    snake（S型）與 commissioner（盟主決定；自動路徑時盟主還沒排，預設 S型）：奇數輪 1->N、偶數輪 N->1
        --    linear（順序）：每一輪都是 1->N
        FOR r IN 1..total_rounds LOOP
            FOR t IN 1..team_count LOOP
                IF target_league.draft_order_type = 'linear' OR r % 2 <> 0 THEN
                    -- 順序每輪都正序；S型的奇數輪：陣列索引從 1 到 N
                    current_manager_id := manager_ids[t];
                ELSE
                    -- S型的偶數輪：陣列索引從 N 到 1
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
        -- （manager_ids 就是本次產生的第 1 輪順序；選秀結束時 update_league_lifecycle 的 G-0 會以第 1 輪倒序重寫，規則相同）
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

        -- 4b. 重新產生順序＝盟主還沒排（與 draft_init 一致；盟主決定的聯盟用預設 S型）
        UPDATE league_settings
        SET draft_order_decided_at = NULL
        WHERE league_id = target_league.league_id;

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

notify pgrst, 'reload schema';

delete from public.schema_migrations where version = '20270176_auto_generate_clear_stale_waiver';
