-- #112：加入聯盟的「人數上限檢查＋新增成員」改成原子操作。
--
-- 舊做法（leagueJoin.js）：先數人數、再 insert 成員，兩步之間沒有鎖，同時加入可能超過聯盟上限。
-- 新做法：join_league(聯盟, 玩家) 在同一個交易裡，先對「這個聯盟」上交易鎖（advisory lock），
--         再檢查狀態、名額、預留席位，最後新增成員。同一聯盟的加入會排隊，不會超過上限。
--
-- 只新增函式，不改既有資料表；可重複執行。呼叫端（route）之後再改用 .rpc('join_league')，在那之前行為完全不變。
--
-- 回傳 jsonb：{ ok: true } 或 { ok: false, error: '中文訊息', status: 400|403|404 }（訊息與 leagueJoin.js 相同）

create or replace function public.join_league(p_league_id uuid, p_manager_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_max int;
  v_members int;
  v_others int;
  v_name text;
begin
  perform pg_advisory_xact_lock(hashtextextended('league_join:' || p_league_id::text, 0));

  select status into v_status from league_statuses where league_id = p_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', '找不到這個聯盟', 'status', 404);
  end if;
  if v_status <> 'pre-draft' then
    return jsonb_build_object('ok', false, 'error', '這個聯盟已經選秀完成，球季已開始', 'status', 400);
  end if;

  if exists (select 1 from league_finalized_status where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'error', '這個聯盟已鎖定隊伍名單，請聯絡管理員解除鎖定', 'status', 403);
  end if;

  select coalesce(max_teams, 0) into v_max from league_settings where league_id = p_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', '讀取聯盟設定失敗', 'status', 500);
  end if;

  if exists (select 1 from league_members where league_id = p_league_id and manager_id = p_manager_id) then
    return jsonb_build_object('ok', false, 'error', '你已經是這個聯盟的成員', 'status', 400);
  end if;

  select count(*) into v_members from league_members where league_id = p_league_id;
  -- 別人的待處理邀請也占席位（他自己的邀請不算，那個席位本來就是他的）
  select count(distinct i.manager_id) into v_others
  from league_invites i
  where i.league_id = p_league_id and i.status = 'pending'
    and i.manager_id <> p_manager_id
    and not exists (select 1 from league_members m where m.league_id = p_league_id and m.manager_id = i.manager_id);

  if v_members >= v_max then
    return jsonb_build_object('ok', false, 'error', '聯盟名額已滿', 'status', 400);
  end if;
  if v_members + v_others >= v_max then
    return jsonb_build_object('ok', false, 'status', 400,
      'error', '聯盟名額已被邀請中的玩家預留（' || v_others || ' 位受邀的人還沒回覆）。請等對方回覆，或請管理員先取消邀請');
  end if;

  select name into v_name from managers where manager_id = p_manager_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', '找不到這位玩家', 'status', 404);
  end if;

  insert into league_members (league_id, manager_id, nickname, role, joined_at)
  values (p_league_id, p_manager_id, v_name, 'member', now());

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.join_league(uuid, uuid) from public, anon, authenticated;
grant execute on function public.join_league(uuid, uuid) to service_role;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270122_join_league') on conflict do nothing;
