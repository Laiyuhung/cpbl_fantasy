-- #382：加人／丟人／名單移動的寫入補洞（故障注入與併發測試找到的問題）。可重複執行。還原：rollbacks/rollback_atomic_roster_writes.sql
--
-- 1) drop_player（新）：只丟人的流程原本在 JS 分五步寫入（刪名單 → 往後同步 → 刪持有／轉 Waiver → 記 DROP），
--    任何一步中斷（逾時、Worker 中止、資料庫暫時失敗）都會留下「還持有但不在每日名單上」或「少一筆異動紀錄」的半套狀態。
--    改成資料庫同一個交易，並和 add_drop_player 共用名單鎖；p_request_id 是冪等鍵（同一個 id 重送，已成功過就回傳原結果）。
-- 2) add_drop_player：新增兩個可省略的參數
--    · p_trade_group_id 同時是冪等鍵：同一個 id 重送（提交後回應遺失、使用者再按一次）不會再加一次、不會多記 ADD。
--    · p_limits：名單上限、先發上限、外籍上限、每週 Add 次數。route 在鎖外先檢查（為了給好的訊息），
--      但兩個請求同時進來時各自都通過檢查、一起提交就會超過上限；這裡在鎖內、寫入之後重新計算，超過就 raise 整段回滾。
-- 3) roster_move：新增 p_limits（各守位人數上限），同樣在鎖內重新檢查，兩個人同時搶最後一個守位只有一個成功。
-- 舊的呼叫方式（不帶新參數）行為不變。部署順序：先執行這份 SQL，再部署網站（新版網站呼叫 drop_player；舊版網站照常運作）。

drop function if exists public.add_drop_player(uuid, uuid, uuid, uuid, text, date, date, text, date, date, uuid);
drop function if exists public.roster_move(uuid, uuid, date, jsonb);

create or replace function public.add_drop_player(
  p_league_id uuid, p_manager_id uuid, p_add_player_id uuid, p_drop_player_id uuid, p_slot text,
  p_start date, p_end date, p_drop_mode text, p_off_waiver date, p_today date,
  p_trade_group_id uuid default gen_random_uuid(),
  p_limits jsonb default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_own record;
  v_total int; v_active int; v_ft int; v_fa int; v_week int;
begin
  if p_drop_player_id is not null and (coalesce(p_drop_mode, '') not in ('delete', 'waiver') or (p_drop_mode = 'waiver' and p_off_waiver is null)) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '丟人方式不正確');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('roster:' || p_league_id::text || ':' || p_manager_id::text, 0));

  -- 冪等重送：同一個 p_trade_group_id 已經成功加過這位球員（提交後回應遺失、使用者再按一次）→ 回傳原結果，不再寫任何東西
  if exists (
    select 1 from transactions
    where league_id = p_league_id and manager_id = p_manager_id and player_id = p_add_player_id
      and transaction_type = 'ADD' and trade_group_id = p_trade_group_id
  ) then
    return jsonb_build_object('ok', true, 'replayed', true, 'slot', coalesce(
      (select r.position from league_roster_positions r
        where r.league_id = p_league_id and r.manager_id = p_manager_id and r.player_id = p_add_player_id and r.game_date = p_start), p_slot));
  end if;

  select manager_id into v_own from league_player_ownership where league_id = p_league_id and player_id = p_add_player_id;
  if found then
    if v_own.manager_id = p_manager_id then
      return jsonb_build_object('ok', false, 'status', 409, 'error', '你已經擁有這位球員了');
    elsif v_own.manager_id is not null then
      return jsonb_build_object('ok', false, 'status', 409, 'error', '這位球員剛剛已被其他玩家加入');
    else
      return jsonb_build_object('ok', false, 'status', 409, 'error', '這位球員目前在 Waiver 中，不能直接加入，請改用 Waiver 申請');
    end if;
  end if;

  if p_drop_player_id is not null and not exists (
    select 1 from league_player_ownership where league_id = p_league_id and manager_id = p_manager_id and player_id = p_drop_player_id
  ) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '要釋出的球員不在你的名單裡');
  end if;

  begin
    insert into league_player_ownership (league_id, manager_id, player_id, status, acquired_at)
    values (p_league_id, p_manager_id, p_add_player_id, 'On Team', now());
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這位球員剛剛已被其他玩家加入');
  end;

  insert into league_roster_positions (league_id, manager_id, player_id, position, game_date)
  select p_league_id, p_manager_id, p_add_player_id, p_slot, d::date
  from generate_series(p_start::timestamp, coalesce(p_end, p_start)::timestamp, interval '1 day') d
  on conflict (league_id, player_id, game_date) do update
    set manager_id = excluded.manager_id, position = excluded.position;

  if p_drop_player_id is not null then
    if p_drop_mode = 'delete' then
      delete from league_player_ownership
      where league_id = p_league_id and manager_id = p_manager_id and player_id = p_drop_player_id;
    else
      update league_player_ownership
      set status = 'Waiver', off_waiver = p_off_waiver, manager_id = null
      where league_id = p_league_id and player_id = p_drop_player_id;
    end if;
    delete from league_roster_positions
    where league_id = p_league_id and manager_id = p_manager_id and player_id = p_drop_player_id and game_date >= p_today;
  end if;

  perform public.sync_roster_forward(p_league_id, p_manager_id, p_start);

  insert into transactions (league_id, player_id, manager_id, transaction_type, trade_group_id)
  values (p_league_id, p_add_player_id, p_manager_id, 'ADD', p_trade_group_id);
  if p_drop_player_id is not null then
    insert into transactions (league_id, player_id, manager_id, transaction_type, trade_group_id)
    values (p_league_id, p_drop_player_id, p_manager_id, 'DROP', p_trade_group_id);
  end if;

  -- 鎖內重新檢查上限（route 的檢查在鎖外，兩個同時進來的請求會各自通過）。超過就 raise：整個交易回滾，包含上面所有寫入。
  if p_limits is not null then
    select count(*),
           count(*) filter (where upper(r.position) not in ('NA', 'MINOR', 'IL', 'DL')),
           count(*) filter (where lower(btrim(coalesce(pl.identity::text, ''))) = 'foreigner'),
           count(*) filter (where lower(btrim(coalesce(pl.identity::text, ''))) = 'foreigner' and upper(r.position) not in ('NA', 'MINOR', 'IL', 'DL'))
      into v_total, v_active, v_ft, v_fa
      from league_roster_positions r left join player_list pl on pl.player_id = r.player_id
     where r.league_id = p_league_id and r.manager_id = p_manager_id and r.game_date = p_start;
    if (p_limits ? 'total') and v_total > (p_limits->>'total')::int then
      raise exception 'limit_exceeded:total:%/%', v_total, (p_limits->>'total')::int;
    end if;
    if (p_limits ? 'active') and v_active > (p_limits->>'active')::int then
      raise exception 'limit_exceeded:active:%/%', v_active, (p_limits->>'active')::int;
    end if;
    if (p_limits ? 'foreign_total') and coalesce((p_limits->>'foreign_total')::int, 0) > 0 and v_ft > (p_limits->>'foreign_total')::int then
      raise exception 'limit_exceeded:foreign_total:%/%', v_ft, (p_limits->>'foreign_total')::int;
    end if;
    if (p_limits ? 'foreign_active') and coalesce((p_limits->>'foreign_active')::int, 0) > 0 and v_fa > (p_limits->>'foreign_active')::int then
      raise exception 'limit_exceeded:foreign_active:%/%', v_fa, (p_limits->>'foreign_active')::int;
    end if;
    if (p_limits ? 'week_limit') and (p_limits ? 'win_start') and (p_limits ? 'win_end') then
      select count(*) into v_week from transactions
       where league_id = p_league_id and manager_id = p_manager_id and transaction_type in ('ADD', 'WAIVER ADD')
         and transaction_time >= (p_limits->>'win_start')::timestamptz and transaction_time <= (p_limits->>'win_end')::timestamptz;
      if v_week > (p_limits->>'week_limit')::int then
        raise exception 'limit_exceeded:week:%/%', v_week, (p_limits->>'week_limit')::int;
      end if;
    end if;
  end if;

  return jsonb_build_object('ok', true, 'slot', p_slot);
end;
$$;

-- p_limits：{ "<守位>": 人數上限, ... }，只放這次移動會影響到的守位（BN 不放）。
create or replace function public.roster_move(p_league_id uuid, p_manager_id uuid, p_date date, p_updates jsonb, p_limits jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int;
  v_done int;
  v_pos text;
  v_cnt int;
begin
  if jsonb_typeof(p_updates) <> 'array' or jsonb_array_length(p_updates) = 0 or jsonb_array_length(p_updates) > 10 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '移動內容格式錯誤');
  end if;
  v_n := jsonb_array_length(p_updates);

  perform pg_advisory_xact_lock(hashtextextended('roster:' || p_league_id::text || ':' || p_manager_id::text, 0));

  update league_roster_positions t
  set position = u.new_position
  from jsonb_to_recordset(p_updates) as u(player_id uuid, new_position text)
  where t.league_id = p_league_id and t.manager_id = p_manager_id and t.game_date = p_date and t.player_id = u.player_id;
  get diagnostics v_done = row_count;

  -- 每一位球員都必須在這一天的名單上；少一個就整個回滾（不留下兩個人佔同一格的半套狀態）
  if v_done <> v_n then
    raise exception 'roster_move: % of % players not on roster at %', v_n - v_done, v_n, p_date using errcode = 'P0001';
  end if;

  -- 鎖內重新檢查各守位人數（route 的檢查在鎖外，兩個同時進來的移動會各自通過）
  if p_limits is not null then
    for v_pos in select jsonb_object_keys(p_limits) loop
      select count(*) into v_cnt from league_roster_positions
       where league_id = p_league_id and manager_id = p_manager_id and game_date = p_date and position = v_pos;
      if v_cnt > (p_limits->>v_pos)::int then
        raise exception 'limit_exceeded:position:%:%/%', v_pos, v_cnt, (p_limits->>v_pos)::int;
      end if;
    end loop;
  end if;

  perform public.sync_roster_forward(p_league_id, p_manager_id, p_date);
  return jsonb_build_object('ok', true, 'updated', v_done);
end;
$$;

-- 只丟人（ownership DELETE）：刪名單、往後同步、刪持有或轉 Waiver、記 DROP，同一個交易。
-- p_drop_mode：'delete'（同日加入又釋出、或 Waiver 天數 0：直接回 FA）｜'waiver'（進 Waiver，p_off_waiver 為解凍日）。
-- 回傳 { ok: true, action: 'deleted'|'waiver' } 或 { ok: false, status, error }；p_request_id 同一個 id 重送，已成功過就回 { ok: true, replayed: true }。
create or replace function public.drop_player(
  p_league_id uuid, p_manager_id uuid, p_player_id uuid, p_drop_mode text, p_off_waiver date, p_today date,
  p_request_id uuid default gen_random_uuid()
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_own record;
begin
  if coalesce(p_drop_mode, '') not in ('delete', 'waiver') or (p_drop_mode = 'waiver' and p_off_waiver is null) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '丟人方式不正確');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('roster:' || p_league_id::text || ':' || p_manager_id::text, 0));

  if exists (
    select 1 from transactions
    where league_id = p_league_id and manager_id = p_manager_id and player_id = p_player_id
      and transaction_type = 'DROP' and trade_group_id = p_request_id
  ) then
    return jsonb_build_object('ok', true, 'replayed', true, 'action', p_drop_mode);
  end if;

  select id, manager_id into v_own from league_player_ownership where league_id = p_league_id and player_id = p_player_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '這個聯盟裡沒有這位球員');
  end if;
  if v_own.manager_id is distinct from p_manager_id then
    return jsonb_build_object('ok', false, 'status', 403, 'error', '這位球員不是你的');
  end if;

  delete from league_roster_positions
   where league_id = p_league_id and manager_id = p_manager_id and player_id = p_player_id and game_date >= p_today;
  perform public.sync_roster_forward(p_league_id, p_manager_id, p_today);

  if p_drop_mode = 'delete' then
    delete from league_player_ownership where id = v_own.id;
  else
    update league_player_ownership
       set status = 'Waiver', acquired_at = now(), manager_id = null, off_waiver = p_off_waiver
     where id = v_own.id;
  end if;

  insert into transactions (league_id, player_id, manager_id, transaction_type, trade_group_id)
  values (p_league_id, p_player_id, p_manager_id, 'DROP', p_request_id);

  return jsonb_build_object('ok', true, 'action', p_drop_mode);
end;
$$;

revoke all on function public.add_drop_player(uuid, uuid, uuid, uuid, text, date, date, text, date, date, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.roster_move(uuid, uuid, date, jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.drop_player(uuid, uuid, uuid, text, date, date, uuid) from public, anon, authenticated;
grant execute on function public.add_drop_player(uuid, uuid, uuid, uuid, text, date, date, text, date, date, uuid, jsonb) to service_role;
grant execute on function public.roster_move(uuid, uuid, date, jsonb, jsonb) to service_role;
grant execute on function public.drop_player(uuid, uuid, uuid, text, date, date, uuid) to service_role;

insert into public.schema_migrations (version) values ('20270157_atomic_roster_writes') on conflict do nothing;
notify pgrst, 'reload schema';
