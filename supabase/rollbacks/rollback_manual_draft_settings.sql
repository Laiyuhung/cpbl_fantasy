-- 還原 20270178_manual_draft_settings.sql：函式恢復成套用前的定義，移除新函式、觸發器、約束與欄位。可重複執行。
--   draft_init → 20270172；draft_make_pick → 20270126；draft_tick_league → 20261120；draft_reorder → 20270173；
--   auto_generate_draft_picks → 20270176（以上逐字複製）。
--   移除 unfinalize_league_teams、_draft_build_picks、league_settings_draft_guard_trg 與它的函式、draft_type 的 check 約束、
--   manual_draft_deadline 欄位（欄位裡的值會一起刪掉；P2 的表單還不會寫入這個欄位，只有手動改資料才會有值）。
--   網站程式在函式不存在時會退回原本的解除鎖定做法，先還原資料庫或先還原網站都可以。
--   注意：若已經套用 P3（20270179 之後）並建立了依賴這些物件的東西，請先還原 P3。這裡的 drop 不用 cascade，有依賴時會直接報錯而不是連帶刪除。

create or replace function public.draft_init(p_league_id uuid, p_total_rounds int, p_manager_order uuid[], p_pick_sequence uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teams int := coalesce(array_length(p_manager_order, 1), 0);
  v_start timestamptz;
  v_picktime text;
  v_members uuid[];
  v_r int;
begin
  if v_teams = 0 or p_total_rounds is null or p_total_rounds < 1 or p_total_rounds > 100 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀參數不正確');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));

  if exists (select 1 from draft_picks where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀順序已經產生過了', 'code', 'DRAFT_EXISTS');
  end if;

  select live_draft_time, live_draft_pick_time into v_start, v_picktime from league_settings where league_id = p_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '找不到設定');
  end if;

  if p_pick_sequence is null then
    -- 與原本完全相同：S型
    insert into draft_picks (league_id, round_number, pick_number, manager_id, is_auto_picked)
    select p_league_id, r, (r - 1) * v_teams + i + 1,
           p_manager_order[case when r % 2 = 0 then v_teams - i else i + 1 end],
           false
    from generate_series(1, p_total_rounds) r, generate_series(0, v_teams - 1) i;
  else
    -- 網站端算好的整份序列：長度、成員、每輪每人剛好一次都要通過
    if array_length(p_pick_sequence, 1) is distinct from v_teams * p_total_rounds then
      return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀順序長度不正確');
    end if;
    select array_agg(manager_id order by manager_id) into v_members from league_members where league_id = p_league_id;
    if v_members is null or (select array_agg(x order by x) from unnest(p_manager_order) x) is distinct from v_members then
      return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀順序的成員與聯盟成員不一致');
    end if;
    for v_r in 1..p_total_rounds loop
      if (select array_agg(x order by x) from unnest(p_pick_sequence[(v_r - 1) * v_teams + 1 : v_r * v_teams]) x) is distinct from v_members then
        return jsonb_build_object('ok', false, 'status', 400, 'error', '第 ' || v_r || ' 輪不是每位玩家剛好一次');
      end if;
    end loop;
    insert into draft_picks (league_id, round_number, pick_number, manager_id, is_auto_picked)
    select p_league_id, ((i - 1) / v_teams) + 1, i, p_pick_sequence[i], false
    from generate_series(1, v_teams * p_total_rounds) i;
  end if;

  update league_statuses set status = 'pre-draft' where league_id = p_league_id;

  -- 重新產生順序＝盟主還沒排（盟主決定的聯盟會用預設 S型）
  update league_settings set draft_order_decided_at = null where league_id = p_league_id;

  -- 第 1 順位時限 = 選秀開始時間 + 每順位時間（與 draft_tick_league 的規則相同）
  if v_start is not null and v_picktime is not null then
    update draft_picks set deadline = v_start + make_interval(secs => public.draft_pick_duration_seconds(v_picktime))
    where league_id = p_league_id and pick_number = 1;
  end if;

  return jsonb_build_object('ok', true, 'teams', v_teams, 'rounds', p_total_rounds, 'total_picks', v_teams * p_total_rounds);
end;
$$;

revoke all on function public.draft_init(uuid, int, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.draft_init(uuid, int, uuid[], uuid[]) to service_role;

create or replace function public.draft_make_pick(p_league_id uuid, p_manager_id uuid, p_player_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur draft_picks%rowtype;
  v_limit_text text;
  v_picktime text;
  v_limit int;
  v_next uuid;
  v_foreign_count int;
  v_is_foreign boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));

  select * into v_cur from draft_picks
  where league_id = p_league_id and player_id is null
  order by pick_number asc limit 1
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀目前不在進行中，或已經結束');
  end if;
  if v_cur.manager_id <> p_manager_id then
    return jsonb_build_object('ok', false, 'status', 403, 'error', '還沒輪到你選秀');
  end if;

  if exists (select 1 from draft_picks where league_id = p_league_id and player_id = p_player_id) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '這位球員已經被選走了');
  end if;
  if not exists (select 1 from player_list where player_id = p_player_id) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '找不到這位球員');
  end if;

  select foreigner_active_limit, live_draft_pick_time into v_limit_text, v_picktime from league_settings where league_id = p_league_id;
  -- 外籍上限：只有設定成數字才限制（'No limit' 之類的文字不限制），規則與 draft/pick route 相同
  if v_limit_text is not null and btrim(v_limit_text) ~ '^\d+$' then
    v_limit := btrim(v_limit_text)::int;
    select identity = 'foreigner' into v_is_foreign from player_list where player_id = p_player_id;
    if coalesce(v_is_foreign, false) then
      select count(*) into v_foreign_count
      from draft_picks dp join player_list pl on pl.player_id = dp.player_id
      where dp.league_id = p_league_id and dp.manager_id = p_manager_id and pl.identity = 'foreigner';
      if v_foreign_count >= v_limit then
        return jsonb_build_object('ok', false, 'status', 400, 'error', '外籍球員已達上限（' || v_limit || '），不能再選外籍球員');
      end if;
    end if;
  end if;

  update draft_picks set player_id = p_player_id, picked_at = now(), is_auto_picked = false
  where pick_id = v_cur.pick_id and player_id is null;
  if not found then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這一順位已經被其他請求完成了');
  end if;

  -- 下一位的時限（和選人在同一個交易；選完最後一順位就沒有下一位）
  select pick_id into v_next from draft_picks
  where league_id = p_league_id and player_id is null
  order by pick_number asc limit 1;
  if v_next is not null then
    update draft_picks set deadline = now() + make_interval(secs => public.draft_pick_duration_seconds(v_picktime))
    where pick_id = v_next;
  end if;

  return jsonb_build_object('ok', true, 'pick_id', v_cur.pick_id, 'pick_number', v_cur.pick_number);
end;
$$;

revoke all on function public.draft_make_pick(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.draft_make_pick(uuid, uuid, uuid) to service_role;

create or replace function public.draft_tick_league(p_league_id uuid, p_engage boolean default false)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status   text;
  v_start    timestamptz;
  v_picktime text;
  v_total    integer;
  v_remain   integer;
  v_cur      public.draft_picks%rowtype;
  v_dur      integer;
  v_last     timestamptz;
  v_pid      uuid;
  v_qid      uuid;
  v_rows     integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));

  select ls.status, s.live_draft_time, s.live_draft_pick_time
    into v_status, v_start, v_picktime
  from public.league_statuses ls
  join public.league_settings s on s.league_id = ls.league_id
  where ls.league_id = p_league_id;
  if not found then return 'no_league'; end if;

  select count(*), count(*) filter (where player_id is null) into v_total, v_remain
  from public.draft_picks where league_id = p_league_id;
  if v_total = 0 then return 'no_picks'; end if;
  if v_remain = 0 then return 'complete'; end if;
  if v_start is null or now() < v_start then return 'not_started'; end if;
  if v_status not in ('pre-draft', 'drafting now') then return 'not_in_draft'; end if;

  if v_status = 'pre-draft' then
    update public.league_statuses set status = 'drafting now' where league_id = p_league_id;
  end if;

  select * into v_cur from public.draft_picks
  where league_id = p_league_id and player_id is null
  order by pick_number asc
  limit 1
  for update;
  if not found then return 'complete'; end if;

  v_dur := public.draft_pick_duration_seconds(v_picktime);

  -- 第 1 順位的時限一律 = 目前的選秀開始時間 + 每順位時間。
  -- 時限是在產生選秀順序時就寫入的，之後選秀時間被改過，舊時限會留著：
  -- 往後改 → 倒數跳出幾小時；往前改 → 舊時限已過，一開始就被自動選走。
  if v_remain = v_total then
    if v_cur.deadline is distinct from v_start + make_interval(secs => v_dur) then
      update public.draft_picks
         set deadline = v_start + make_interval(secs => v_dur)
       where pick_id = v_cur.pick_id;
      v_cur.deadline := v_start + make_interval(secs => v_dur);
    end if;
  elsif v_cur.deadline is null then
    select picked_at into v_last from public.draft_picks
    where league_id = p_league_id and player_id is not null
    order by pick_number desc limit 1;
    update public.draft_picks
       set deadline = coalesce(v_last, now()) + make_interval(secs => v_dur)
     where pick_id = v_cur.pick_id;
    return 'deadline_set';
  end if;

  if v_cur.deadline >= now() then return 'waiting'; end if;

  select o_player_id, o_queue_id into v_pid, v_qid
  from public.draft_choose_player(p_league_id, v_cur.manager_id);
  if v_pid is null then return 'no_player'; end if;

  update public.draft_picks
     set player_id = v_pid, is_auto_picked = true, picked_at = now()
   where pick_id = v_cur.pick_id and player_id is null;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then return 'already_picked'; end if;

  if v_qid is not null then
    delete from public.draft_queues where queue_id = v_qid;
  end if;

  update public.draft_picks
     set deadline = now() + make_interval(secs => v_dur)
   where pick_id = (
     select pick_id from public.draft_picks
     where league_id = p_league_id and player_id is null
     order by pick_number asc limit 1
   );
  return 'auto_picked';
end;
$$;

revoke all on function public.draft_tick_league(uuid, boolean) from public, anon, authenticated;
grant execute on function public.draft_tick_league(uuid, boolean) to service_role;

create or replace function public.draft_reorder(p_league_id uuid, p_manager_order uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teams int := coalesce(array_length(p_manager_order, 1), 0);
  v_status text;
  v_type text;
  v_total int;
  v_members uuid[];
  v_first uuid[];
  v_prev uuid[];
  v_changed int;
  v_saved timestamptz;
begin
  if v_teams = 0 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '順位資料不正確');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));

  select status::text into v_status from league_statuses where league_id = p_league_id;
  if v_status is distinct from 'pre-draft' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '只有選秀開始前才能調整選秀順位', 'code', 'NOT_PRE_DRAFT');
  end if;

  select count(*) into v_total from draft_picks where league_id = p_league_id;
  if v_total = 0 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '還沒有產生選秀順序', 'code', 'NO_ORDER');
  end if;
  if exists (select 1 from draft_picks where league_id = p_league_id and player_id is not null) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '已經有球員被選走，不能再調整選秀順位', 'code', 'DRAFT_STARTED');
  end if;

  -- 成員集合：傳進來的順序必須不重複、且與聯盟成員、目前第 1 輪的成員完全相同
  select array_agg(manager_id order by manager_id) into v_members from league_members where league_id = p_league_id;
  if (select count(distinct x) from unnest(p_manager_order) x) <> v_teams
     or (select array_agg(x order by x) from unnest(p_manager_order) x) is distinct from v_members then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '順位的成員必須與聯盟成員完全相同（每位玩家一次）');
  end if;
  select array_agg(manager_id order by manager_id) into v_first from draft_picks where league_id = p_league_id and round_number = 1;
  if v_first is distinct from v_members or v_total % v_teams <> 0 then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '目前的選秀順序與聯盟成員不一致，請先處理後再調整');
  end if;

  select coalesce(draft_order_type, 'snake') into v_type from league_settings where league_id = p_league_id;

  -- 修改前的第 1 輪順序（僅供除錯，放在回傳裡）
  select array_agg(manager_id order by pick_number) into v_prev from draft_picks where league_id = p_league_id and round_number = 1;

  -- 調整第 1 輪：linear 每輪同一順序；snake 與 commissioner 其他輪依 S型連動。只更新「真的會變」的列。
  update draft_picks dp
  set manager_id = x.new_manager
  from (
    select q.pick_number,
           case
             when v_type = 'linear' then
               p_manager_order[((q.pick_number - 1) % v_teams) + 1]
             else
               p_manager_order[case when q.round_number % 2 = 0 then v_teams - ((q.pick_number - 1) % v_teams) else ((q.pick_number - 1) % v_teams) + 1 end]
           end as new_manager
    from draft_picks q
    where q.league_id = p_league_id
  ) x
  where dp.league_id = p_league_id
    and dp.pick_number = x.pick_number
    and dp.manager_id is distinct from x.new_manager;
  get diagnostics v_changed = row_count;

  -- 盟主明確儲存過順序（同一個交易：上面任何一步失敗都不會設到）。順序沒變也算「已排」。
  update league_settings set draft_order_decided_at = clock_timestamp() where league_id = p_league_id
  returning draft_order_decided_at into v_saved;

  return jsonb_build_object(
    'ok', true, 'teams', v_teams, 'rounds', v_total / v_teams, 'updated', v_total,
    'changed', v_changed > 0, 'changed_picks', v_changed, 'saved_at', v_saved::text,
    'previous_first_round', to_jsonb(v_prev)
  );
end;
$$;

revoke all on function public.draft_reorder(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.draft_reorder(uuid, uuid[]) to service_role;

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
        -- 4a-0. 先清掉這個聯盟殘留的 Waiver 順位（#532）
        --   走到這裡的聯盟「還沒有籤表」，正常情況下不會有 Waiver 列（寫入 Waiver 的路徑都在產生籤表時或選秀結束後，
        --   唯一會刪籤表的 fn_reset_failed_drafts 會一併刪 Waiver）。若有殘留（例如手動刪了籤表、或已不在聯盟的人的列），
        --   下面逐筆 upsert 會撞上 uniq_league_rank (league_id, rank)（initially immediate），整個呼叫失敗，
        --   同一輪所有聯盟的自動產生都一起回滾。殘留的順位在沒有籤表時沒有意義，直接刪掉再依本次第 1 輪重寫。
        -----------------------------------------------------------------------
        DELETE FROM waiver_priority WHERE league_id = target_league.league_id;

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

drop trigger if exists league_settings_draft_guard_trg on public.league_settings;
drop function if exists public.trg_league_settings_draft_guard();
drop function if exists public.unfinalize_league_teams(uuid, uuid);
drop function if exists public._draft_build_picks(uuid, int, uuid[], uuid[]);
alter table public.league_settings drop constraint if exists league_settings_draft_type_check;
alter table public.league_settings drop column if exists manual_draft_deadline;

notify pgrst, 'reload schema';

delete from public.schema_migrations where version = '20270178_manual_draft_settings';
