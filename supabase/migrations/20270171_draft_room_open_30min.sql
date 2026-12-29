-- #502（資料庫端）：選秀室改成「選秀前 30 分鐘」開放，並把聯盟狀態檢查由每 15 分鐘改成每分鐘。可重複執行。
-- 還原：supabase/rollbacks/rollback_draft_room_open_30min.sql
--
-- 為什麼：
--   · 玩家在總攬頁等選秀時，前端要在「選秀前 30 分鐘」起每 30 秒重讀狀態（#502 前端）；原本程式實際是選秀前 1 小時就把狀態改成
--     drafting now（update_league_lifecycle 的 DRAFT START 段：live_draft_time - interval '1 hour' <= now()），而且因為排程每 15 分鐘才跑一次，
--     實際開放時間落在選秀前 45～60 分鐘，與維護者想的「30 分鐘」不一致。
--   · 選秀時間一到，draft_tick（每 10 秒）本來就會把 pre-draft 改成 drafting now；這支只管「提早開放選秀室」那段。
--
-- 改了什麼（只有兩件事）：
--   1. update_league_lifecycle()：函式本體以「正式庫目前實際部署的定義」（2026-12-29 以 pg_get_functiondef 唯讀取得，與 20261206_draft_roster_layout.sql
--      及 baseline 逐字相同）為基底，**只改一行**：選秀開放視窗 interval '1 hour' → interval '30 minutes'。
--      「選秀後 30 分鐘內仍會開放」的上界（live_draft_time > NOW() - INTERVAL '30 minutes'）、選秀結束後 15 分鐘才收尾的門檻都沒動。
--      CREATE OR REPLACE 會保留函式的擁有者與既有授權（postgres、service_role）。
--   2. 排程：update-league-status-every-15-mins（*/15 * * * *）換成 update-league-status-every-minute（* * * * *），指令不變。
--      pg_cron 不能直接改排程名稱，所以先 unschedule 舊的、再 schedule 新的（舊排程不存在或新排程已存在都能重複執行）。
--      pg_cron 同一個排程同一時間只會跑一次（上一次還沒跑完，下一次會排隊），不會互相重疊。
--
-- 每分鐘執行的負載（唯讀量測，近 7 天 324 次、0 次失敗）：平均 0.051 秒、p95 0.074 秒、最長 0.119 秒；一天 1440 次約 72 秒 CPU（一顆核心的 0.09%）。
-- 對照：資料庫已有每分鐘的排程（cpbl-live-tick、cpbl-trans-tick、notify-push）與每 10 秒的 draft-tick；pg_cron 的執行歷史由 purge-cron-run-history 每天清除。
--
-- 函式內各段改成每分鐘的行為審視（沒有任何段落依賴「剛好每 15 分鐘」，所以除了上面那一行，函式其他部分不需要調整）：
--   1. DRAFT START：狀態條件式（status = 'pre-draft' 且在視窗內且已有選秀順序）；改完就不再符合，重複執行不會重複改。
--   2. DRAFT END（含寫入名單、Waiver、陣容、對戰組合）：靠「drafting now 且最後一手超過 15 分鐘前」觸發，處理完同一個交易內就改成
--      post-draft & pre-season，下一次不會再掃到；15 分鐘是「最後一手後的等待時間」，與排程間隔無關。每分鐘後，收尾會在最後一手後 15～16 分鐘發生
--      （原本 15～30 分鐘），選秀室因此在最後一手後約 15 分鐘關閉，不再多等 0～15 分鐘。
--   3. SEASON START：以台灣日期 <= 今天判斷；*/15 也包含 :00，所以開季日 00:00 本來就會在台灣 00:00 當下改狀態，每分鐘不改變這點。
--   4. PLAYOFFS START、5. FINISH：條件式、只更新符合條件的列，改完不再符合；每分鐘多跑只是多幾次空的 UPDATE（0 列）。
--   狀態改變時的 trigger（notify_draft_start、league_statuses_broadcast）只在 old.status 與 new.status 不同時才觸發，所以不會因為每分鐘執行而重複通知或廣播。
--   注意（行為變化，不是 bug）：第一順位的人收到的「輪到你選秀了」通知是在狀態改成 drafting now 當下送出（draft_notify_progress），
--   原本是選秀前 45～60 分鐘，改完是選秀前約 30 分鐘；通知以 draft-turn:<pick_id> 去重，只會送一次。
--
-- 套用後請確認：select jobname, schedule, active from cron.job where jobname like 'update-league-status%';（只應有 every-minute 一筆）。

CREATE OR REPLACE FUNCTION public.update_league_lifecycle()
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
    ---------------------------------------------------------------------------
    -- 1. DRAFT START (狀態: pre-draft -> drafting now)
    ---------------------------------------------------------------------------
    UPDATE league_statuses ls
    SET status = 'drafting now'
    FROM league_settings lset, 
        league_finalized_status lfs  -- 將 JOIN 改為 FROM 中的列表
    WHERE ls.league_id = lset.league_id
    AND ls.league_id = lfs.league_id -- 在這裡處理原本 JOIN 的關聯
    AND ls.status = 'pre-draft'
    AND lset.live_draft_time IS NOT NULL
    AND lset.live_draft_time - INTERVAL '30 minutes' <= NOW()
    AND lset.live_draft_time > NOW() - INTERVAL '30 minutes'
    AND EXISTS (
        SELECT 1 FROM draft_picks dp WHERE dp.league_id = ls.league_id
    );

    FOR _target_league IN
        -- 修正：這裡要 JOIN league_settings 才能抓到 unfreeze_time 設定
        SELECT ls.league_id, lset.post_draft_players_unfreeze_time
        FROM league_statuses ls
        JOIN league_settings lset ON ls.league_id = lset.league_id
        WHERE ls.status = 'drafting now'
          AND EXISTS (
              SELECT 1 FROM draft_picks dp
              WHERE dp.league_id = ls.league_id
                AND dp.pick_number = (SELECT MAX(pick_number) FROM draft_picks WHERE league_id = ls.league_id)
                AND dp.picked_at IS NOT NULL
                AND dp.picked_at < (NOW() - INTERVAL '15 minutes')
          )
    LOOP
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
                        _home_manager, -- 確保這一欄 NOT NULL，如果 _home 是 NULL 則交換
                        _away_manager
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
        
    END LOOP;

    ---------------------------------------------------------------------------
    -- 3. SEASON START (狀態: post-draft & pre-season -> in season)
    ---------------------------------------------------------------------------
    UPDATE league_statuses ls
    SET status = 'in season'
    FROM league_settings lset
    WHERE ls.league_id = lset.league_id
      AND ls.status = 'post-draft & pre-season'
      AND lset.start_scoring_on IS NOT NULL
      -- 這裡做轉換：先把字串轉日期，再跟「台灣當下的日期」比較
      AND TO_DATE(lset.start_scoring_on, 'YYYY.MM.DD') <= (NOW() AT TIME ZONE 'Asia/Taipei')::DATE;

    ---------------------------------------------------------------------------
    -- 4. PLAYOFFS START (狀態: in season -> playoffs)
    -- 觸發條件：league_playoff_eliminated 表中出現該聯盟的玩家紀錄
    ---------------------------------------------------------------------------
    UPDATE public.league_statuses ls
    SET status = 'playoffs',
        updated_at = NOW()
    WHERE ls.status = 'in season'
      -- 只要該聯盟有玩家出現在淘汰/晉級名單表中，就把狀態改為 playoffs
      AND EXISTS (
          SELECT 1 FROM public.league_playoff_seeds lps
          WHERE lps.league_id = ls.league_id
      );

    ---------------------------------------------------------------------------
    -- 5. FINISH LEAGUE (狀態: playoffs -> finished)
    -- 觸發條件：該聯盟的所有玩家 (以 league_members 為準) 都已經出現在 league_playoff_eliminated 名單中
    ---------------------------------------------------------------------------
    UPDATE public.league_statuses ls
    SET status = 'finished',
        updated_at = NOW()
    WHERE ls.status = 'playoffs'
      -- 1. 確保該聯盟內確實有玩家 (避免 0 = 0 的防呆機制)
      AND (
          SELECT COUNT(*) 
          FROM public.league_members lm 
          WHERE lm.league_id = ls.league_id
      ) > 0
      -- 2. 聯盟總玩家數 == 名單中的玩家數
      AND (
          SELECT COUNT(*) 
          FROM public.league_members lm 
          WHERE lm.league_id = ls.league_id
      ) = (
          SELECT COUNT(*) 
          FROM public.league_playoff_eliminated lpe 
          WHERE lpe.league_id = ls.league_id
      );

END;$function$;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'update-league-status-every-15-mins') then
    perform cron.unschedule('update-league-status-every-15-mins');
  end if;
  if exists (select 1 from cron.job where jobname = 'update-league-status-every-minute') then
    perform cron.unschedule('update-league-status-every-minute');
  end if;
  perform cron.schedule('update-league-status-every-minute', '* * * * *', 'select update_league_lifecycle();');
end $$;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270171_draft_room_open_30min') on conflict do nothing;
