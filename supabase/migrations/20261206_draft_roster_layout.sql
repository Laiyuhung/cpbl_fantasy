-- 選秀結束後的陣容：照選秀頁「我的陣容」的排位寫入（不再全部放板凳）；聯盟狀態檢查改成每 15 分鐘一次。
--
-- 一、陣容排位
--   原本 update_league_lifecycle 在選秀結束時，把每位被選中的球員整個賽季每一天都寫成 BN（板凳）；
--   選秀頁「我的陣容」顯示的先發排法只是網頁即時算的預覽，沒有存進資料庫，所以選完之後進陣容頁全部都在板凳。
--   這份新增 draft_roster_layout(league_id, manager_id)（把 src/lib/draftAutoLayout.js 的排位規則用 SQL 重寫一份，
--   結果與選秀頁一致），並把 update_league_lifecycle 的 E 段改成用它寫入。其餘段落（對戰組合、Waiver 順位、狀態轉換…）一個字都沒動。
--   已經用舊流程處理過的聯盟（例如這份執行前就已經變成 post-draft 的）可以用 repair_draft_roster_positions(聯盟ID) 補救。
-- 二、排程
--   排程名稱「update-league-status-every-5-mins」實際是每 30 分鐘一次；改成每 15 分鐘一次，並改名成 update-league-status-every-15-mins。
--   這個函式每次只處理「條件剛好成立」的聯盟，處理完狀態就會改變，所以跑得更頻繁不會重複處理（已檢查）。
-- 可重複執行。

-- ── 1. 配對用的遞迴函式（二分圖「增廣路徑」配對，和 src/lib/draftAutoLayout.js 的 tryMatch 一模一樣）─────────
-- p_cands：[[格位鍵…], …]（每位候選球員可放的先發格位，依優先順序）
-- p_idx：現在要幫第幾位候選球員（從 0 起算）找格位；p_visited：這一輪已經看過的格位；p_owner：{格位鍵: 佔用者的候選編號}
-- 回傳 {ok, visited, owner}。失敗時 owner 不變（只有成功的路徑才會改動），visited 要往上傳，和原本共用同一個 Set 的行為一致。
create or replace function public._draft_match_try(p_cands jsonb, p_idx integer, p_visited jsonb, p_owner jsonb)
returns jsonb
language plpgsql
immutable
as $fn$
declare
  v_slot  text;
  v_vis   jsonb := p_visited;
  v_own   jsonb := p_owner;
  v_owner integer;
  v_r     jsonb;
begin
  for v_slot in select jsonb_array_elements_text(p_cands -> p_idx) loop
    if v_vis ? v_slot then continue; end if;
    v_vis := v_vis || jsonb_build_object(v_slot, true);
    if not (v_own ? v_slot) then
      v_own := v_own || jsonb_build_object(v_slot, p_idx);
      return jsonb_build_object('ok', true, 'visited', v_vis, 'owner', v_own);
    end if;
    v_owner := (v_own ->> v_slot)::integer;
    v_r := public._draft_match_try(p_cands, v_owner, v_vis, v_own);
    v_vis := v_r -> 'visited';
    v_own := v_r -> 'owner';
    if (v_r ->> 'ok')::boolean then
      v_own := v_own || jsonb_build_object(v_slot, p_idx);
      return jsonb_build_object('ok', true, 'visited', v_vis, 'owner', v_own);
    end if;
  end loop;
  return jsonb_build_object('ok', false, 'visited', v_vis, 'owner', v_own);
end;
$fn$;

-- ── 2. 選秀陣容自動排位（和選秀頁「我的陣容」同一套規則，見 src/lib/draftAutoLayout.js）─────────────────
-- 一位玩家選到的球員，盡量填進先發格位（守位資格做二分圖配對：可放守位少的先排、同樣的看選秀順序），
-- 放不下的才放板凳 BN；先發外籍球員超過 foreigner_active_limit 的直接放 BN。
-- 回傳每位球員的守位名稱（C、1B、…、OF、Util、SP、RP、P、BN；不帶編號，和 league_roster_positions.position 的存法一致）。
create or replace function public.draft_roster_layout(p_league_id uuid, p_manager_id uuid)
returns table(player_id uuid, slot_label text)
language plpgsql
stable
set search_path = public, pg_temp
as $fn$
declare
  v_active  text[] := array['C','1B','2B','3B','SS','CI','MI','LF','CF','RF','OF','Util','SP','RP','P'];
  v_rp      jsonb;
  v_limit   integer;
  v_slots   text[] := '{}';   -- 先發格位鍵（C、1B、SP1、SP2…；同一守位有多格才加編號）
  v_labels  text[] := '{}';   -- 對應的守位名稱
  v_entries jsonb  := '[]'::jsonb;
  v_blocked uuid[] := '{}';
  v_cands   jsonb;
  v_lists   jsonb;
  v_owner   jsonb  := '{}'::jsonb;
  v_res     jsonb;
  v_matched jsonb  := '{}'::jsonb;   -- player_id -> 守位名稱
  r         record;
  lbl       text;
  cnt       integer;
  i         integer;
  pos       text[];
  elig      text[];
  slot_key  text;
  cand_idx  integer;
begin
  select s.roster_positions, s.foreigner_active_limit into v_rp, v_limit
  from public.league_settings s where s.league_id = p_league_id;
  if v_rp is null then return; end if;

  foreach lbl in array v_active loop
    cnt := coalesce(nullif(trim(v_rp ->> lbl), '')::numeric, 0)::integer;
    for i in 1..cnt loop
      v_slots  := v_slots  || (case when cnt > 1 then lbl || i::text else lbl end);
      v_labels := v_labels || lbl;
    end loop;
  end loop;

  -- 這位玩家選到的球員（依選秀順序）與可放守位
  for r in
    select (row_number() over (order by dp.pick_number) - 1)::integer as ord,
           dp.player_id as pid, pl.batter_or_pitcher as bop, pl.identity as ident,
           coalesce(pp.position_list, bp.position_list, '') as pos_list
    from public.draft_picks dp
    join public.player_list pl on pl.player_id = dp.player_id
    left join public.v_batter_positions bp on bp.player_id = dp.player_id
    left join public.v_pitcher_positions pp on pp.player_id = dp.player_id
    where dp.league_id = p_league_id and dp.manager_id = p_manager_id and dp.player_id is not null
    order by dp.pick_number
  loop
    pos := array(select trim(x) from unnest(string_to_array(r.pos_list, ',')) as x where trim(x) <> '');
    if r.bop = 'batter'  then pos := array_append(pos, 'Util'::text); end if;
    if r.bop = 'pitcher' then pos := array_append(pos, 'P'::text); end if;
    -- 去重（保留第一次出現的順序），只留聯盟有開的先發守位
    elig := array(
      select t.p from (select u.p, min(u.n) as n from unnest(pos) with ordinality as u(p, n) group by u.p) t
      where t.p = any(v_active) and t.p = any(v_labels)
      order by t.n);
    v_entries := v_entries || jsonb_build_array(jsonb_build_object(
      'pid', r.pid, 'ord', r.ord,
      'foreign', lower(coalesce(r.ident, '')) in ('foreigner', 'f'),
      'pos', to_jsonb(elig)));
  end loop;

  if jsonb_array_length(v_entries) = 0 then return; end if;

  -- 先發外籍名額：超過上限的外籍球員直接放 BN（保留可放守位最少、選得早的）
  if v_limit is not null then
    select coalesce(array_agg(x.pid), '{}') into v_blocked from (
      select (e ->> 'pid')::uuid as pid
      from jsonb_array_elements(v_entries) e
      where (e ->> 'foreign')::boolean
      order by jsonb_array_length(e -> 'pos'), (e ->> 'ord')::integer
      offset greatest(0, v_limit)
    ) x;
  end if;

  -- 候選球員：可放格位少的排前面、同樣的選得早的排前面
  select coalesce(jsonb_agg(jsonb_build_object('pid', c.pid, 'slots', c.slots)
                            order by jsonb_array_length(c.slots), c.ord), '[]'::jsonb)
    into v_cands
  from (
    select (e ->> 'pid')::uuid as pid, (e ->> 'ord')::integer as ord,
           (select coalesce(jsonb_agg(z.slot order by array_position(v_active, z.label), z.idx), '[]'::jsonb)
              from (select s.slot, s.label, s.idx from unnest(v_slots, v_labels) with ordinality as s(slot, label, idx)) z
             where z.label in (select jsonb_array_elements_text(e -> 'pos'))) as slots
    from jsonb_array_elements(v_entries) e
    where not ((e ->> 'pid')::uuid = any(v_blocked))
  ) c
  where jsonb_array_length(c.slots) > 0;

  select coalesce(jsonb_agg(c.o -> 'slots' order by c.n), '[]'::jsonb) into v_lists
  from jsonb_array_elements(v_cands) with ordinality as c(o, n);

  for i in 0 .. jsonb_array_length(v_cands) - 1 loop
    v_res   := public._draft_match_try(v_lists, i, '{}'::jsonb, v_owner);
    v_owner := v_res -> 'owner';
  end loop;

  -- 配對結果：格位 → 候選編號 → 球員
  for slot_key, cand_idx in select o.key, o.value::integer from jsonb_each_text(v_owner) o loop
    v_matched := v_matched || jsonb_build_object(
      (v_cands -> cand_idx) ->> 'pid',
      v_labels[array_position(v_slots, slot_key)]);
  end loop;

  return query
    select (e ->> 'pid')::uuid, coalesce(v_matched ->> (e ->> 'pid'), 'BN')
    from jsonb_array_elements(v_entries) e
    order by (e ->> 'ord')::integer;
end;
$fn$;

-- ── 3.（補救用，可選）已經用舊流程處理過的聯盟：把「全部放板凳」改成自動排位 ───────────────────────
-- 只動「還是原樣」的列：該玩家的這位球員，整個賽季每一天都還是 BN（沒有被玩家動過、也沒有被異動流程改過）。
-- 用法：select * from public.repair_draft_roster_positions('聯盟ID');   回傳每位玩家改了幾位球員。
create or replace function public.repair_draft_roster_positions(p_league_id uuid)
returns table(manager_id uuid, players_updated integer)
language plpgsql
set search_path = public, pg_temp
as $fn$
declare
  m record;
  n integer;
begin
  for m in select distinct dp.manager_id as mid from public.draft_picks dp
           where dp.league_id = p_league_id and dp.player_id is not null loop
    with lay as (select l.player_id as pid, l.slot_label from public.draft_roster_layout(p_league_id, m.mid) l),
         untouched as (
           select rp.player_id as pid from public.league_roster_positions rp
           where rp.league_id = p_league_id and rp.manager_id = m.mid
           group by rp.player_id
           having bool_and(rp."position" = 'BN')
         ),
         upd as (
           update public.league_roster_positions rp
              set "position" = lay.slot_label
             from lay join untouched u on u.pid = lay.pid
            where rp.league_id = p_league_id and rp.manager_id = m.mid and rp.player_id = lay.pid
              and lay.slot_label <> 'BN'
           returning rp.player_id
         )
    select count(distinct upd.player_id)::integer into n from upd;
    manager_id := m.mid; players_updated := coalesce(n, 0);
    return next;
  end loop;
end;
$fn$;

revoke all on function public._draft_match_try(jsonb, integer, jsonb, jsonb), public.draft_roster_layout(uuid, uuid), public.repair_draft_roster_positions(uuid) from public, anon, authenticated;
grant execute on function public._draft_match_try(jsonb, integer, jsonb, jsonb), public.draft_roster_layout(uuid, uuid), public.repair_draft_roster_positions(uuid) to service_role;

-- ── 3b. update_league_lifecycle（只有 E 段改動）──────────────────────────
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
    AND lset.live_draft_time - INTERVAL '1 hour' <= NOW()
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

END;$function$
;

-- ── 4. 排程：每 15 分鐘 ─────────────────────────────────────────────────
do $cron$
begin
  perform cron.unschedule(jobid) from cron.job where jobname = 'update-league-status-every-5-mins';
  perform cron.schedule('update-league-status-every-15-mins', '*/15 * * * *', 'select update_league_lifecycle();');
end
$cron$;
