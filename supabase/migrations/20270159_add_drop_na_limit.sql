-- #382 追加（PR 審查）：add_drop_player 鎖內也重新檢查 NA 格數。
-- route 在鎖外看到 NA 有空位就把新球員放進 NA；兩個同時進來的請求會各自選 NA，鎖內只重算總數／先發／外籍／每週次數，
-- 所以 NA 只剩 1 格時兩個請求都能成功，留下 2 人佔 NA。route 現在選 NA 時會在 p_limits 帶 { "na": NA 格數 }，這裡在鎖內重算。
-- 只有這一個函式（簽章不變）；可重複執行。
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
  v_total int; v_active int; v_ft int; v_fa int; v_week int; v_na int;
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
           count(*) filter (where lower(btrim(coalesce(pl.identity::text, ''))) = 'foreigner' and upper(r.position) not in ('NA', 'MINOR', 'IL', 'DL')),
           count(*) filter (where upper(r.position) = 'NA')
      into v_total, v_active, v_ft, v_fa, v_na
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
    if (p_limits ? 'na') and v_na > (p_limits->>'na')::int then
      raise exception 'limit_exceeded:na:%/%', v_na, (p_limits->>'na')::int;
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

revoke all on function public.add_drop_player(uuid, uuid, uuid, uuid, text, date, date, text, date, date, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.add_drop_player(uuid, uuid, uuid, uuid, text, date, date, text, date, date, uuid, jsonb) to service_role;

insert into public.schema_migrations (version) values ('20270159_add_drop_na_limit') on conflict do nothing;
notify pgrst, 'reload schema';
