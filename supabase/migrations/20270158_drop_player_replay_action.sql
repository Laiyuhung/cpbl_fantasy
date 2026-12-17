-- #382 追加：drop_player 重送（同一個 request id）時，回報的 action 要反映「第一次實際發生的事」。
-- 20270157 的重送分支直接回傳呼叫端這次算出的 p_drop_mode；但呼叫端是依「現在」的持有狀態算的（剛進 Waiver 的球員 acquired_at＝現在），
-- 所以第一次進 Waiver 的丟人，重送時會被回報成「直接釋出」。資料沒有被重複寫入，只是回應的 action／訊息不對。
-- 只有這一個函式；可重複執行。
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
  v_cur record;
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
    -- 重送時以「現在的持有狀態」回報當初的結果（呼叫端這次算的 p_drop_mode 是依現在的狀態，不是第一次的）：
    -- 持有紀錄是 Waiver → 當初進了 Waiver（附解凍日）；已經沒有紀錄 → 當初直接釋出。
    select status, off_waiver into v_cur from league_player_ownership where league_id = p_league_id and player_id = p_player_id;
    return jsonb_build_object('ok', true, 'replayed', true,
      'action', case when v_cur.status = 'Waiver' then 'waiver' else 'delete' end,
      'off_waiver', case when v_cur.status = 'Waiver' then v_cur.off_waiver end);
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

revoke all on function public.drop_player(uuid, uuid, uuid, text, date, date, uuid) from public, anon, authenticated;
grant execute on function public.drop_player(uuid, uuid, uuid, text, date, date, uuid) to service_role;

insert into public.schema_migrations (version) values ('20270158_drop_player_replay_action') on conflict do nothing;
notify pgrst, 'reload schema';
