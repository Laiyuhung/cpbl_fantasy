-- #511：自動產生籤表依「順位方式」、基準順序改隨機；#519 第 2 項：重置選秀時一併清掉「盟主已排」記錄。可重複執行。
-- 還原：supabase/rollbacks/rollback_auto_generate_order_type.sql
-- 前置：必須先套用 20270172_draft_order_types.sql（league_settings.draft_order_type、draft_order_decided_at）；沒套用會在最前面明確報錯，不會留下壞掉的函式。
--
-- 背景
--   選秀前 12 小時，排程 draft-maintenance（每 30 分鐘，run_draft_maintenance）會呼叫 auto_generate_draft_picks()，替「名單已鎖定、還沒有籤表」的聯盟代為產生選秀順序。
--   這支函式原本：永遠 S型、成員依 joined_at（加入先後）排序（先加入的人永遠第 1 順位）、完全不讀 league_settings.draft_order_type。
--   #510 新增了「順位方式」（S型／順序／盟主決定），手動按「產生選秀順序」會照設定，但自動路徑沒有，主委忘了按時會被默默改成 S型（依加入先後）。
--
-- 改了什麼
--   1. auto_generate_draft_picks()：
--        · 讀 league_settings.draft_order_type：snake＝S型（奇數輪 1→N、偶數輪 N→1）；linear＝順序（每輪都是 1→N）；
--          commissioner＝盟主決定：自動路徑只在「還沒有籤表」時才會跑，此時盟主不可能已經排過（調整順位需要先有籤表），所以預設 S型。
--        · 基準（第 1 輪）順序改成隨機（ARRAY_AGG ... ORDER BY random()），不再依 joined_at；與手動產生（網站端隨機洗牌）語意一致。
--          洗牌只在這條自動路徑用 SQL 的 random()；手動路徑仍由網站端的純函式負責。
--        · 產生籤表時把 league_settings.draft_order_decided_at 設成 null（與 draft_init 一致：重新產生視為盟主還沒排）。
--        · 選後 Waiver 初始順位（4a 段）依「本次產生的第 1 輪順序」倒反（第 1 順位 → Waiver 最後一名）：原本就是 manager_ids[t] → rank N-t+1，
--          manager_ids 現在是隨機基準順序，所以自然依實際第 1 輪順序。
--          update_league_lifecycle 的 G-0 段（選秀結束後）會以 draft_picks 第 1 輪倒序重寫 waiver_priority（on conflict do update），
--          兩處規則相同（第 t 順位 → rank N-t+1）；選秀前盟主用 draft_reorder 調整順位時 waiver_priority 不會跟著改，
--          所以「最後寫入者」是選秀結束時的 G-0，Waiver 順位一律以選秀結束時的第 1 輪順序為準。
--        · 保留：security definer、search_path = public, pg_temp（20270119 設定的；create or replace 會重設 config，所以這裡明確寫出）、
--          只對「還沒有籤表」的聯盟執行（不重複產生）、第 1 順位 deadline 的計算、輪數的計算。
--          授權不變：create or replace 保留既有授權（postgres、service_role；anon／authenticated 沒有）；這支 migration 不含 grant／revoke。
--   2. fn_reset_failed_drafts()：重置選秀（開始後 30 分鐘沒人選）刪掉 draft_picks 時，同一個 UPDATE 把 draft_order_decided_at 一併設成 null
--      （順序已被刪除，「盟主已排」不再成立；否則舊值會殘留，之後的自動產生或畫面會誤以為盟主排過）。其他行為與授權完全不變
--      （security invoker、沒有 config、postgres 與 service_role 可執行）。
--      這是全專案唯一會刪除 draft_picks 的路徑（SQL 函式與網站程式都找過）；league 刪除時的 cascade 會連 league_settings 一起刪，不需要處理。
--
-- 函式本體以「正式庫目前實際部署的定義」為基底（製作本 PR 時以 pg_get_functiondef 唯讀取得，與 20261116_na_slot_and_roster_slim.sql／baseline 的本體逐字相同），
-- 只做上面列的修改。
--
-- 套用順序：這支只動資料庫函式，網站程式不依賴它；先部署網站或先套用都安全。
--   · 先套用：下次排程（每 30 分鐘）起，自動產生就依順位方式。
--   · 先部署網站：設定頁的說明文字會先寫新行為，到套用 migration 之前自動產生仍是舊行為（S型、依加入先後）；影響範圍僅限「選秀前 12 小時、
--     主委還沒按產生」的聯盟，且只差在這段空窗。建議兩者同一天完成。

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'league_settings' and column_name = 'draft_order_decided_at'
  ) or not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'league_settings' and column_name = 'draft_order_type'
  ) then
    raise exception '請先套用 20270172_draft_order_types.sql（league_settings.draft_order_type、draft_order_decided_at 還不存在）';
  end if;
end $$;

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

        -- D. 重置聯盟設定 (時間設為 NULL；順序已被刪除，「盟主已排」記錄一併清成 NULL，#519)
        UPDATE public.league_settings
        SET live_draft_time = NULL,
            draft_order_decided_at = NULL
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

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270174_auto_generate_order_type') on conflict do nothing;
