-- #541：奇數隊聯盟選秀收尾時，輪空（NULL）旋轉到陣列前半後，manager_id_a 會被寫入 NULL（league_matchups.manager_id_a 是 NOT NULL，整個收尾會回滾）。
--   沿用舊版 update_league_lifecycle 的邏輯，不是 #535 引入的；正常鎖隊流程要求偶數隊，所以現行聯盟不會走到。可重複執行。
-- 還原：supabase/rollbacks/rollback_finish_draft_odd_teams.sql
-- 前置：必須先套用 20270177_finish_draft_function.sql。
--
-- 改了什麼（只改一處，其餘與 20270177 的 finish_draft_for_league 逐字相同，測試比對）：
--   寫入 league_matchups 時，_home_manager 是 NULL（輪空）就與 _away_manager 交換：manager_id_a 放真人、manager_id_b 放 NULL（輪空）。
--   偶數隊時 _managers 沒有 NULL，行為完全不變。CREATE OR REPLACE 保留既有授權（只有 postgres、service_role 能執行）。
--
-- 套用順序：只動資料庫函式，網站程式不依賴它；先部署網站或先套用都安全。

do $$
begin
  if not exists (select 1 from public.schema_migrations where version = '20270177_finish_draft_function') then
    raise exception '請先套用 20270177_finish_draft_function.sql';
  end if;
end $$;

CREATE OR REPLACE FUNCTION public.finish_draft_for_league(p_league_id uuid)
 RETURNS void
 LANGUAGE plpgsql
AS $function$DECLARE
    -- 變數: [2. DRAFT END] 階段使用
    _target_league RECORD;
    _week_start DATE;
    _final_end_date DATE;

    -- [新增] 處理選秀後 Waiver 的變數
    _unfreeze_days INT;
    _post_draft_off_waiver DATE;
    
    -- 變數: 賽程生成演算法使用
    _managers uuid[];        -- 儲存經理名單的陣列
    _manager_count int;      -- 經理總數
    _week_rec RECORD;        -- 迴圈跑賽程週次用
    _half_count int;         -- 總數的一半(決定有幾場對戰)
    _i int;                  -- 迴圈計數器
    _home_manager uuid;      -- 主隊(或A隊)
    _away_manager uuid;      -- 客隊(或B隊)
    _last_element uuid;      -- 陣列旋轉用
    _rotated_managers uuid[]; -- 旋轉後的陣列
BEGIN
    -- 選秀結束的收尾（#503 P1）：原本是 update_league_lifecycle 的 DRAFT END 迴圈本體，原封不動搬過來。
    -- 呼叫端負責判斷「什麼時候該收尾」（即時選秀：drafting now 且最後一手超過 15 分鐘；手動登錄：送出時）；
    -- 這裡不再檢查狀態與 15 分鐘門檻，只要求聯盟存在（籤表要已經完整）。
    SELECT lset.league_id, lset.post_draft_players_unfreeze_time
    INTO _target_league
    FROM league_settings lset
    WHERE lset.league_id = p_league_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'finish_draft_for_league：找不到聯盟 %', p_league_id;
    END IF;

        -- A. [日期初始化] (維持原樣)
        SELECT MIN(week_start), MAX(week_end) INTO _week_start, _final_end_date
        FROM league_schedule WHERE league_id = _target_league.league_id;
        IF _final_end_date IS NULL THEN _final_end_date := CURRENT_DATE; END IF;
        IF _week_start IS NULL THEN _week_start := CURRENT_DATE; END IF;

        -- B. [計算選秀後解凍日期]
        -- 邏輯：從 '1 day' 提取數字 1，加上當前台北日期 + 1
        _unfreeze_days := COALESCE((REGEXP_MATCH(_target_league.post_draft_players_unfreeze_time, '\d+'))[1]::INT, 0);
        _post_draft_off_waiver := (NOW() AT TIME ZONE 'Asia/Taipei')::DATE + (_unfreeze_days + 1);

        -- C. [搬運：被選中的球員] 狀態設為 'On Team'
        INSERT INTO public.league_player_ownership (league_id, player_id, status, manager_id, acquired_at, off_waiver)
        SELECT dp.league_id, dp.player_id, 'On Team', dp.manager_id, NOW(), NULL
        FROM draft_picks dp
        WHERE dp.league_id = _target_league.league_id
          AND dp.player_id IS NOT NULL 
          AND dp.manager_id IS NOT NULL
        ON CONFLICT (league_id, player_id) DO UPDATE 
        SET status = 'On Team', manager_id = EXCLUDED.manager_id, acquired_at = NOW(), off_waiver = NULL;

        -- D. [搬運：沒被選中的球員] 狀態設為 'Waiver'
        INSERT INTO public.league_player_ownership (league_id, player_id, status, manager_id, acquired_at, off_waiver)
        SELECT 
            _target_league.league_id, 
            pl.player_id, 
            'Waiver', 
            NULL, 
            NOW(), 
            _post_draft_off_waiver -- 剛算好的解凍日期
        FROM public.player_list pl
        WHERE NOT EXISTS (
            -- 排除掉該聯盟已經被選走的球員
            SELECT 1 FROM draft_picks dp 
            WHERE dp.league_id = _target_league.league_id 
              AND dp.player_id = pl.player_id
        )
        ON CONFLICT (league_id, player_id) DO UPDATE 
        SET status = 'Waiver', manager_id = NULL, off_waiver = _post_draft_off_waiver;

        -- E. 初始化 Roster Positions：照選秀頁「我的陣容」的自動排位（盡量先發，放不下放 BN），
        --    整個賽季每一天都先放同樣的位置（之後玩家可以在陣容頁自己調整）。
        INSERT INTO public.league_roster_positions (league_id, manager_id, player_id, game_date, position)
        SELECT _target_league.league_id, lay.manager_id, lay.player_id, d.day_series::date, lay.slot_label
        FROM (
            SELECT m.manager_id, l.player_id, l.slot_label
            FROM (SELECT DISTINCT dp.manager_id FROM draft_picks dp
                  WHERE dp.league_id = _target_league.league_id
                    AND dp.player_id IS NOT NULL AND dp.manager_id IS NOT NULL) m
            CROSS JOIN LATERAL public.draft_roster_layout(_target_league.league_id, m.manager_id) l
        ) lay
        CROSS JOIN generate_series(_week_start, _final_end_date, INTERVAL '1 day') AS d(day_series)
        ON CONFLICT (league_id, player_id, game_date) DO NOTHING;

        -----------------------------------------------------------------------
        -- G. [新增] 自動生成對戰組合 (Generate Matchups) - Round Robin
        -----------------------------------------------------------------------

        -----------------------------------------------------------------------
        -- G-0. [新增] 初始化 Waiver Priority (選秀首輪倒序)
        -----------------------------------------------------------------------
        INSERT INTO public.waiver_priority (league_id, manager_id, rank)
        SELECT 
            dp.league_id, 
            dp.manager_id, 
            -- 使用 ROW_NUMBER 搭配選秀順位倒序來生成 Rank
            ROW_NUMBER() OVER (ORDER BY dp.pick_number DESC) as rank
        FROM public.draft_picks dp
        WHERE dp.league_id = _target_league.league_id
          AND dp.round_number = 1
        ON CONFLICT (league_id, manager_id) DO UPDATE 
        SET rank = EXCLUDED.rank, updated_at = NOW();
        
        
        -- G-1. 抓取該聯盟所有經理 (隨機排序以打亂初始對戰)
        SELECT array_agg(manager_id ORDER BY random()) INTO _managers
        FROM league_members
        WHERE league_id = _target_league.league_id;
        
        _manager_count := array_length(_managers, 1);

        -- G-2. 處理奇數隊伍 (加入 NULL 作為輪空 Bye)
        IF _manager_count % 2 <> 0 THEN
            _managers := _managers || NULL::uuid;
            _manager_count := _manager_count + 1;
        END IF;

        _half_count := _manager_count / 2;

        -- G-3. 遍歷所有「例行賽 (regular_season)」的週次
        FOR _week_rec IN 
            SELECT week_number, week_type, week_start, week_end
            FROM league_schedule
            WHERE league_id = _target_league.league_id
              AND week_type = 'regular_season' -- 只排例行賽
            ORDER BY week_number ASC
        LOOP
            -- G-4. 根據目前陣列順序，生成該週對戰
            -- 邏輯：陣列頭尾配對 (1 vs N, 2 vs N-1, ...)
            FOR _i IN 1 .. _half_count LOOP
                _home_manager := _managers[_i];
                _away_manager := _managers[_manager_count - _i + 1];

                -- 寫入對戰表 (排除雙方都是 NULL 的情況，雖然邏輯上不太可能發生)
                IF _home_manager IS NOT NULL OR _away_manager IS NOT NULL THEN
                    INSERT INTO public.league_matchups (
                        league_id,
                        week_number,
                        week_type,
                        start_date,
                        end_date,
                        manager_id_a,
                        manager_id_b
                    ) VALUES (
                        _target_league.league_id,
                        _week_rec.week_number,
                        _week_rec.week_type,
                        _week_rec.week_start,
                        _week_rec.week_end,
                        COALESCE(_home_manager, _away_manager), -- manager_id_a 一定要有人：_home 是 NULL（輪空）就與 _away 交換（#541）
                        CASE WHEN _home_manager IS NULL THEN NULL ELSE _away_manager END
                    );
                END IF;
            END LOOP;

            -- G-5. 陣列旋轉 (Round-Robin Rotation)
            -- 邏輯：固定第 1 位 (_managers[1])，其餘元素順時針旋轉
            -- 原始: [1, 2, 3, 4, 5, 6]
            -- 變為: [1, 6, 2, 3, 4, 5] (最後一位移到第二位)
            
            -- 取得最後一位元素
            _last_element := _managers[_manager_count];
            
            -- 重組陣列: [第1位] + [最後1位] + [第2位 到 倒數第2位]
            IF _manager_count > 2 THEN
                _managers := _managers[1:1] || _last_element || _managers[2 : _manager_count - 1];
            ELSE
                -- 如果只有2隊，其實不用轉，或者是簡單交換，但在迴圈邏輯下保持原樣或交換都可
                -- 2隊以上才需要這段旋轉邏輯
                NULL; 
            END IF;
            
        END LOOP;
        
        -----------------------------------------------------------------------

        -- F. 更新聯盟狀態
        UPDATE league_statuses
        SET status = 'post-draft & pre-season'
        WHERE league_id = _target_league.league_id;
        
END;$function$;

notify pgrst, 'reload schema';

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270182_finish_draft_odd_teams') on conflict do nothing;
