-- Waiver / 交易結算的資料正確性修正（#206 #208 #213 #214 #215 #216）
--  #206 交易履行：先鎖持有列、檢查實際改到的列數，並且每筆交易獨立子交易（一筆出錯不影響其他筆）
--  #208 remove_waiver_claim 只能取消 pending 的申請，不能刪掉歷史紀錄
--  #213 過了處理日仍 pending 的申請標成 Fail (Expired)，球員才能回到 FA
--  #214 process_daily_waivers：只處理有申請的玩家、每位玩家獨立子交易、只整理有動靜聯盟的順位
--  #215 Waiver／交易履行也拿 roster 鎖（和 roster_move／add_drop_player 同一把）
--  #216 waiver_priority 的 (league_id, rank) 唯一約束改成 deferrable（整批壓縮順位時不會被中途的暫時重複擋下）
-- 沒有改資料表內容；函式皆為 CREATE OR REPLACE，可用 rollbacks/rollback_waiver_trade_settlement.sql 還原。

alter table public.waiver_priority drop constraint if exists uniq_league_rank;
alter table public.waiver_priority add constraint uniq_league_rank unique (league_id, rank) deferrable initially immediate;

create index if not exists idx_waiver_claims_pending_off_waiver on public.waiver_claims (off_waiver) where status = 'pending';

CREATE OR REPLACE FUNCTION public.add_waiver_claim(p_league_id uuid, p_manager_id uuid, p_player_id uuid, p_drop_player_id uuid, p_off_waiver date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_next int;
  v_row waiver_claims;
  v_own record;
  v_off date;
begin
  perform pg_advisory_xact_lock(hashtextextended('waiver_manager:' || p_manager_id::text, 0));

  -- 球員目前的持有紀錄（鎖住這一列，申請期間不會被改成別人的）
  select manager_id, status, off_waiver into v_own
  from league_player_ownership
  where league_id = p_league_id and player_id = p_player_id
  for share;

  if not found then
    return jsonb_build_object('ok', false, 'status', 409,
      'error', '這位球員已經是自由球員（FA），請直接 Add，不用申請 Waiver');
  end if;
  if v_own.manager_id is not null then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這位球員已被其他玩家擁有，不能申請 Waiver');
  end if;
  if v_own.status is distinct from 'Waiver' then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這位球員已經不在 Waiver 中，請重新整理頁面');
  end if;

  v_off := v_own.off_waiver;
  if v_off is not null and v_off <= (now() at time zone 'Asia/Taipei')::date then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '今天是這位球員的 Waiver 處理日，已不能再申請');
  end if;
  if p_off_waiver is not null and p_off_waiver is distinct from v_off then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這位球員的解凍日已經更新，請重新整理頁面後再申請');
  end if;

  select coalesce(max(personal_priority), 0) + 1 into v_next
  from waiver_claims
  where league_id = p_league_id and manager_id = p_manager_id
    and off_waiver is not distinct from v_off;

  begin
    insert into waiver_claims (league_id, manager_id, player_id, drop_player_id, off_waiver, personal_priority)
    values (p_league_id, p_manager_id, p_player_id, p_drop_player_id, v_off, v_next)
    returning * into v_row;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'status', 400,
      'error', '你已經對這位球員送出過完全相同的 Waiver 申請。請更換要 Drop 的球員，或先取消現有的待處理 Waiver 申請。');
  end;

  return jsonb_build_object('ok', true, 'claim', to_jsonb(v_row));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.remove_waiver_claim(p_manager_id uuid, p_claim_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_claim waiver_claims;
begin
  perform pg_advisory_xact_lock(hashtextextended('waiver_manager:' || p_manager_id::text, 0));

  -- #208：只能取消「待處理」的申請；已經 Success／Fail 的是歷史紀錄，不能刪（刪了 Waiver 結果和交易紀錄就對不上）。
  delete from waiver_claims
  where id = p_claim_id and manager_id = p_manager_id and status = 'pending'
  returning * into v_claim;
  if not found then
    if exists (select 1 from waiver_claims where id = p_claim_id and manager_id = p_manager_id) then
      return jsonb_build_object('ok', false, 'status', 409, 'error', '這筆申請已經處理完畢，無法取消');
    end if;
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到這筆申請，或你沒有權限');
  end if;

  update waiver_claims w
  set personal_priority = r.rn
  from (
    select id, row_number() over (order by personal_priority nulls last, created_at, id)::int as rn
    from waiver_claims
    where league_id = v_claim.league_id and manager_id = p_manager_id and status = 'pending'
      and off_waiver is not distinct from v_claim.off_waiver
  ) r
  where w.id = r.id and w.personal_priority is distinct from r.rn;

  return jsonb_build_object('ok', true);
end;
$function$;

CREATE OR REPLACE FUNCTION public.run_waiver_cycle()
 RETURNS jsonb
 LANGUAGE plpgsql
AS $function$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_started timestamptz := clock_timestamp();
  v_rounds int := 0;
  v_before int;
  v_after int;
  v_first int;
  v_cleared boolean := false;
  v_truncated boolean := false;
  v_error text := null;
  v_expired int := 0;
  v_failed text;
  c_max_rounds constant int := 100;
  c_budget interval := interval '50 seconds';
begin
  perform set_config('app.waiver_failed', '', true);   -- #214：本次執行中失敗的玩家清單（聯盟:玩家，逗號分隔）
  select count(*) into v_before from public.waiver_claims where status = 'pending' and off_waiver = v_today;
  v_first := v_before;

  while v_before > 0 loop
    if v_rounds >= c_max_rounds or clock_timestamp() - v_started > c_budget then
      v_truncated := true;
      exit;
    end if;

    begin
      perform public.process_daily_waivers();   -- 一輪：每位玩家最多成功一筆，維持原本公平順序
    exception when others then
      v_error := sqlerrm;                        -- 只回滾這一輪；前面的輪次保留
      raise warning '[run_waiver_cycle] 第 % 輪失敗：%', v_rounds + 1, sqlerrm;
      exit;
    end;
    v_rounds := v_rounds + 1;

    select count(*) into v_after from public.waiver_claims where status = 'pending' and off_waiver = v_today;
    exit when v_after >= v_before;               -- 這一輪沒有任何進展（例如比賽已開打被略過）就停，不空轉
    v_before := v_after;
  end loop;

  select count(*) into v_after from public.waiver_claims where status = 'pending' and off_waiver = v_today;

  -- #213：處理日已經過了、或根本沒有處理日的 pending 申請不會再被排進任何一輪；
  -- 留著會讓球員永遠停在 Waiver、玩家的申請卡在「處理中」，所以標成過期失敗。
  update public.waiver_claims
     set status = 'Fail (Expired)', updated_at = now()
   where status = 'pending' and (off_waiver is null or off_waiver < v_today);
  get diagnostics v_expired = row_count;

  -- 台灣 01:00 以後才把「沒人申請」的 Waiver 球員轉成 FA（原本最早的清理時間就是 01:00）
  if extract(hour from now() at time zone 'Asia/Taipei') >= 1 then
    perform public.clear_unclaimed_waivers_to_fa();
    v_cleared := true;
  end if;

  select string_agg(distinct x, ',') into v_failed from unnest(string_to_array(coalesce(current_setting('app.waiver_failed', true), ''), ',')) x where x <> '';

  return jsonb_build_object(
    'date', v_today,
    'pending_start', v_first,
    'pending_end', v_after,
    'rounds', v_rounds,
    'cleared', v_cleared,
    'truncated', v_truncated,
    'error', v_error,
    'expired', v_expired,
    'failed_managers', v_failed,
    'seconds', round(extract(epoch from clock_timestamp() - v_started)::numeric, 2)
  );
end;
$function$
;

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

END;$function$
;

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

insert into public.schema_migrations (version) values ('20270136_waiver_trade_settlement') on conflict do nothing;
