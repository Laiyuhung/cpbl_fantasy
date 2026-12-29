-- 還原 20270174_auto_generate_order_type.sql：可重複執行。
--   · auto_generate_draft_picks 還原成「正式庫套用前的定義」（S型、依 joined_at 排序、不讀 draft_order_type、不清 draft_order_decided_at；
--     security definer、search_path = public, pg_temp，授權不變）。
--   · fn_reset_failed_drafts 還原成原本的定義（重置時不清 draft_order_decided_at）。
--   · 兩個函式的本體都與套用前的正式庫定義（pg_get_functiondef）逐字相同。
--   · 不動 league_settings 的欄位（那是 20270172 的範圍）。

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

CREATE OR REPLACE FUNCTION public.fn_reset_failed_drafts()
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
    _target RECORD;
BEGIN
    -- 找出符合「失效」條件的聯盟
    FOR _target IN
        SELECT 
            ls.league_id,
            lset.live_draft_time
        FROM public.league_statuses ls
        JOIN public.league_settings lset ON ls.league_id = lset.league_id
        WHERE 
            -- 1. 時間條件：選秀開始已超過 30 分鐘
            lset.live_draft_time < (NOW() - INTERVAL '30 minutes')
            -- 2. 狀態條件：還在選秀準備或進行中
            AND ls.status IN ('pre-draft', 'drafting now')
            -- 3. 失敗判斷：根本沒產生 Pick，或者產生了但一球都沒選 (picked_at 全為空)
            AND (
                NOT EXISTS (SELECT 1 FROM public.draft_picks dp WHERE dp.league_id = ls.league_id)
                OR 
                NOT EXISTS (SELECT 1 FROM public.draft_picks dp WHERE dp.league_id = ls.league_id AND dp.picked_at IS NOT NULL)
            )
    LOOP
        -- A. 紀錄到重置表
        INSERT INTO public.league_draft_reset (league_id, reset_reason)
        VALUES (_target.league_id, 'Draft failed to start within 30 mins (no picks made)');

        -- B. 清除該聯盟的所有 Pick Order (如果有)
        DELETE FROM public.draft_picks WHERE league_id = _target.league_id;
        
        -- C. 清除 Waiver Priority (選秀沒成功，順位也不算)
        DELETE FROM public.waiver_priority WHERE league_id = _target.league_id;

        -- D. 重置聯盟設定 (時間設為 NULL)
        UPDATE public.league_settings
        SET live_draft_time = NULL
        WHERE league_id = _target.league_id;

        -- E. 取消定案狀態 (Unfinalize Team)
        DELETE FROM public.league_finalized_status
        WHERE league_id = _target.league_id;

        -- F. 回退聯盟狀態
        -- 這裡建議回退到需要重新設定的狀態，假設您的流程中定案前是某個特定狀態
        UPDATE public.league_statuses
        SET status = 'pre-draft' -- 或是您定義的初始狀態
        WHERE league_id = _target.league_id;

        RAISE NOTICE 'League % draft has been reset due to inactivity.', _target.league_id;
    END LOOP;
END;
$function$;

notify pgrst, 'reload schema';

delete from public.schema_migrations where version = '20270174_auto_generate_order_type';
