-- #209：「鎖定隊伍名單」與「加入聯盟」「退出聯盟」共用同一把鎖，避免鎖定後人數變奇數。
--
-- 問題：鎖定（PATCH finalized）先讀成員數確認是偶數、再插入鎖定紀錄；join_league 則在鎖內先確認「還沒鎖定」再新增成員。
--   兩者沒有共用的序列化點，管理員按「鎖定」的同時有人加入，會變成「已鎖定、成員 9 人」，奇數人數一路帶進選秀順序與對戰排程。
--   退出聯盟（member DELETE）也是「先查是否鎖定、再刪除」，同樣會和鎖定交錯。
-- 做法：新增兩個函式，都先取與 join_league 相同的鎖 'league_join:<聯盟>'，名單變動與鎖定對同一聯盟只有一個序列化點。
--   finalize_league_teams(聯盟, 操作者)：確認 pre-draft、成員數為偶數、插入鎖定紀錄（已鎖定視為成功）
--   remove_league_member(聯盟, 成員)：確認未鎖定、不是主委、刪除成員
-- 角色檢查（誰可以鎖定、誰可以移除誰）仍在 route。回傳 jsonb：{ ok: true, ... } 或 { ok: false, error, status }（與 join_league 相同格式）。
-- 只新增函式；可重複執行。還原請用 supabase/rollbacks/rollback_league_roster_lock.sql。

create or replace function public.finalize_league_teams(p_league_id uuid, p_manager_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_members int;
  v_row league_finalized_status;
begin
  perform pg_advisory_xact_lock(hashtextextended('league_join:' || p_league_id::text, 0));

  select status into v_status from league_statuses where league_id = p_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到這個聯盟');
  end if;
  if v_status <> 'pre-draft' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '只有選秀前（pre-draft）才能鎖定或解除鎖定隊伍');
  end if;

  select * into v_row from league_finalized_status where league_id = p_league_id;
  if found then
    return jsonb_build_object('ok', true, 'alreadyFinalized', true, 'record', to_jsonb(v_row));
  end if;

  select count(*) into v_members from league_members where league_id = p_league_id;
  if v_members % 2 <> 0 then
    return jsonb_build_object('ok', false, 'status', 400,
      'error', '成員人數需要是偶數才能鎖定隊伍（目前 ' || v_members || ' 位）');
  end if;

  insert into league_finalized_status (league_id, updated_by)
  values (p_league_id, p_manager_id)
  returning * into v_row;

  return jsonb_build_object('ok', true, 'record', to_jsonb(v_row));
end;
$$;

create or replace function public.remove_league_member(p_league_id uuid, p_manager_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  perform pg_advisory_xact_lock(hashtextextended('league_join:' || p_league_id::text, 0));

  if exists (select 1 from league_finalized_status where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 403, 'error', '聯盟已鎖定隊伍名單，無法退出，請先請管理員解除鎖定');
  end if;

  select role into v_role from league_members where league_id = p_league_id and manager_id = p_manager_id;
  if not found then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到這位成員');
  end if;
  if v_role = 'Commissioner' then
    return jsonb_build_object('ok', false, 'status', 403, 'error', '管理員不能退出聯盟，如要結束請刪除整個聯盟');
  end if;

  delete from league_members where league_id = p_league_id and manager_id = p_manager_id;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.finalize_league_teams(uuid, uuid) from public, anon, authenticated;
revoke all on function public.remove_league_member(uuid, uuid) from public, anon, authenticated;
grant execute on function public.finalize_league_teams(uuid, uuid) to service_role;
grant execute on function public.remove_league_member(uuid, uuid) to service_role;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270135_league_roster_lock') on conflict do nothing;
