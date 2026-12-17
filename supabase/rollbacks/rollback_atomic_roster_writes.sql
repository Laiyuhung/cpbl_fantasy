-- 還原 20270157_atomic_roster_writes.sql：回到 20270125 的 add_drop_player／roster_move（無冪等鍵上限檢查、沒有 drop_player）
drop function if exists public.drop_player(uuid, uuid, uuid, text, date, date, uuid);
drop function if exists public.add_drop_player(uuid, uuid, uuid, uuid, text, date, date, text, date, date, uuid, jsonb);
drop function if exists public.roster_move(uuid, uuid, date, jsonb, jsonb);

CREATE OR REPLACE FUNCTION public.add_drop_player(p_league_id uuid, p_manager_id uuid, p_add_player_id uuid, p_drop_player_id uuid, p_slot text, p_start date, p_end date, p_drop_mode text, p_off_waiver date, p_today date, p_trade_group_id uuid DEFAULT gen_random_uuid())
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_own record;
begin
  -- p_drop_mode 為 null 時「null not in (...)」會是 null（不成立），要用 coalesce，否則會落到 waiver 分支、解凍日變 null
  if p_drop_player_id is not null and (coalesce(p_drop_mode, '') not in ('delete', 'waiver') or (p_drop_mode = 'waiver' and p_off_waiver is null)) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '丟人方式不正確');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('roster:' || p_league_id::text || ':' || p_manager_id::text, 0));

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

  -- 異動紀錄與上面同一個交易：寫不進去整段回滾（每週上限才不會少算）
  insert into transactions (league_id, player_id, manager_id, transaction_type, trade_group_id)
  values (p_league_id, p_add_player_id, p_manager_id, 'ADD', p_trade_group_id);
  if p_drop_player_id is not null then
    insert into transactions (league_id, player_id, manager_id, transaction_type, trade_group_id)
    values (p_league_id, p_drop_player_id, p_manager_id, 'DROP', p_trade_group_id);
  end if;

  return jsonb_build_object('ok', true, 'slot', p_slot);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.roster_move(p_league_id uuid, p_manager_id uuid, p_date date, p_updates jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_n int;
  v_done int;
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

  perform public.sync_roster_forward(p_league_id, p_manager_id, p_date);
  return jsonb_build_object('ok', true, 'updated', v_done);
end;
$function$
;

revoke all on function public.add_drop_player(uuid, uuid, uuid, uuid, text, date, date, text, date, date, uuid) from public, anon, authenticated;
revoke all on function public.roster_move(uuid, uuid, date, jsonb) from public, anon, authenticated;
grant execute on function public.add_drop_player(uuid, uuid, uuid, uuid, text, date, date, text, date, date, uuid) to service_role;
grant execute on function public.roster_move(uuid, uuid, date, jsonb) to service_role;
delete from public.schema_migrations where version = '20270157_atomic_roster_writes';
notify pgrst, 'reload schema';
