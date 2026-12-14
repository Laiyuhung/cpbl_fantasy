-- #96、#104：加人／丟人、名單移動，以及「往後日期同步」改成資料庫裡的單一交易。
--
-- 舊做法（route 裡一段一段寫）：
--   · add-drop：先寫持有、再寫名單格位、最後寫異動紀錄。名單寫入失敗時持有不會回滾（留下「持有但不在名單上」的球員）；
--     異動紀錄寫失敗只記 log，每週異動上限會少算。
--   · roster/move：交換兩位球員格位是兩個獨立 update，其中一個失敗會讓兩人佔同一格；
--     往後同步是 N 個平行 update，第一個錯誤就中斷，後面幾天只同步一半。
-- 新做法：下面三個函式各自在一個交易裡完成，任何一步失敗整段回滾，並對「同一位經理人的名單」上交易鎖。
--
-- 驗證規則（名單上限、外籍上限、每週上限、比賽已開打不能丟…）維持在 route，這裡只負責「寫入」。
-- 只新增函式；可重複執行。route 之後再改用 .rpc，在那之前行為完全不變。
-- 回傳 jsonb：{ ok: true, ... } 或 { ok: false, error: '中文訊息', status: 400|409 }

-- ① 把 from_date 當天的陣容覆蓋到之後每一天（對應 src/lib/server/rosterSync.js 的 syncRosterForward）
--   · from_date 當天沒有陣容（例如季前）→ 改用之後最近一個有陣容的日子當來源，都沒有就什麼都不做
--   · 只存在於未來日期、來源日沒有的球員 → 一律放到 BN
create or replace function public.sync_roster_forward(p_league_id uuid, p_manager_id uuid, p_from_date date)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source date := p_from_date;
  v_positions int;
begin
  perform pg_advisory_xact_lock(hashtextextended('roster:' || p_league_id::text || ':' || p_manager_id::text, 0));

  if not exists (
    select 1 from league_roster_positions
    where league_id = p_league_id and manager_id = p_manager_id and game_date = p_from_date
  ) then
    select min(game_date) into v_source from league_roster_positions
    where league_id = p_league_id and manager_id = p_manager_id and game_date > p_from_date;
    if v_source is null then
      return jsonb_build_object('ok', true, 'source_date', null, 'positions', 0);
    end if;
  end if;

  update league_roster_positions t
  set position = coalesce(s.position, 'BN')
  from league_roster_positions t2
  left join league_roster_positions s
    on s.league_id = t2.league_id and s.manager_id = t2.manager_id and s.game_date = v_source and s.player_id = t2.player_id
  where t2.id = t.id
    and t.league_id = p_league_id and t.manager_id = p_manager_id and t.game_date > v_source
    and t.position is distinct from coalesce(s.position, 'BN');

  select count(distinct position) into v_positions from league_roster_positions
  where league_id = p_league_id and manager_id = p_manager_id and game_date = v_source;

  return jsonb_build_object('ok', true, 'source_date', v_source, 'positions', v_positions);
end;
$$;

-- ② 名單移動：p_updates = [{ "player_id": uuid, "new_position": text }, ...]，先改 p_date 當天，再把當天的整份陣容往後同步
create or replace function public.roster_move(p_league_id uuid, p_manager_id uuid, p_date date, p_updates jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
$$;

-- ③ 加人／丟人（可只加、可加＋丟）：持有、名單格位、丟人、往後同步、異動紀錄在同一個交易
--   p_drop_mode：null（不丟）｜'delete'（當天取得或沒有 Waiver 天數：直接釋出）｜'waiver'（進 Waiver，p_off_waiver 為解凍日）
--   p_start／p_end：新球員要產生名單格位的日期範圍（p_end 為 null 只產生 p_start 一天）
--   p_today：台灣今天；丟人時從這天起刪掉被丟球員的名單格位
create or replace function public.add_drop_player(
  p_league_id uuid, p_manager_id uuid, p_add_player_id uuid, p_drop_player_id uuid, p_slot text,
  p_start date, p_end date, p_drop_mode text, p_off_waiver date, p_today date,
  p_trade_group_id uuid default gen_random_uuid()
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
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
$$;

revoke all on function public.sync_roster_forward(uuid, uuid, date) from public, anon, authenticated;
revoke all on function public.roster_move(uuid, uuid, date, jsonb) from public, anon, authenticated;
revoke all on function public.add_drop_player(uuid, uuid, uuid, uuid, text, date, date, text, date, date, uuid) from public, anon, authenticated;
grant execute on function public.sync_roster_forward(uuid, uuid, date) to service_role;
grant execute on function public.roster_move(uuid, uuid, date, jsonb) to service_role;
grant execute on function public.add_drop_player(uuid, uuid, uuid, uuid, text, date, date, text, date, date, uuid) to service_role;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270125_roster_functions') on conflict do nothing;
