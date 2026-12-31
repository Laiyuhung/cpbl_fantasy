-- 還原 20270180_offline_draft_functions.sql：移除登錄函式；unfinalize_league_teams、設定觸發器恢復成 20270178 的定義，
-- transfer_league_manager 恢復成 20270127、accept_league_transfer_request 恢復成 20270155 的定義（以上逐字複製）。可重複執行。之後若要再還原 20270179，請接著執行 rollback_offline_draft_tables.sql。

create or replace function public.unfinalize_league_teams(p_league_id uuid, p_actor uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text;
  v_deleted int;
begin
  -- 與 finalize_league_teams、join_league、remove_league_member、draft_init 同一把鎖：解除鎖定與產生籤表完全序列化
  perform pg_advisory_xact_lock(hashtextextended('league_join:' || p_league_id::text, 0));

  select status::text into v_status from league_statuses where league_id = p_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到這個聯盟');
  end if;
  if v_status <> 'pre-draft' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '只有選秀前（pre-draft）才能鎖定或解除鎖定隊伍');
  end if;
  if exists (select 1 from draft_picks where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '已經產生選秀順序，不能再解除鎖定隊伍', 'code', 'DRAFT_EXISTS');
  end if;

  delete from league_finalized_status where league_id = p_league_id;
  get diagnostics v_deleted = row_count;
  -- 本來就沒有鎖定：目標狀態已達成，當作成功（與 finalize 的 alreadyFinalized 對稱）
  return jsonb_build_object('ok', true, 'alreadyUnfinalized', v_deleted = 0);
end;
$$;

revoke all on function public.unfinalize_league_teams(uuid, uuid) from public, anon, authenticated;
grant execute on function public.unfinalize_league_teams(uuid, uuid) to service_role;

create or replace function public.trg_league_settings_draft_guard()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.draft_type is distinct from old.draft_type
     and exists (select 1 from draft_picks where league_id = new.league_id) then
    raise exception 'DRAFT_TYPE_LOCKED: 已經產生選秀順序，不能再修改選秀方式' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.trg_league_settings_draft_guard() from public, anon, authenticated;

drop trigger if exists league_settings_draft_guard_trg on public.league_settings;
create trigger league_settings_draft_guard_trg
  before update of draft_type on public.league_settings
  for each row execute function public.trg_league_settings_draft_guard();

create or replace function public.transfer_league_manager(p_league_id uuid, p_old_manager_id uuid, p_new_manager_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old league_members%rowtype;
  v_new_name text;
  v_conflicts text[] := '{}';
  v_results jsonb := '[]'::jsonb;
  v_n int;
  v_t text;
begin
  if p_old_manager_id = p_new_manager_id then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '原玩家與新玩家不能是同一人');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('league_transfer:' || p_league_id::text, 0));

  select * into v_old from league_members where league_id = p_league_id and manager_id = p_old_manager_id;
  if not found then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '原玩家不是這個聯盟的成員');
  end if;
  if v_old.role = 'Commissioner' then
    return jsonb_build_object('ok', false, 'status', 403, 'error', '管理員不能被移轉');
  end if;

  select name into v_new_name from managers where manager_id = p_new_manager_id;
  if not found then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到新玩家');
  end if;
  if exists (select 1 from league_members where league_id = p_league_id and manager_id = p_new_manager_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '新玩家已經是這個聯盟的成員');
  end if;

  -- 新玩家在這個聯盟的各表不能已經有資料
  foreach v_t in array array['draft_picks', 'league_player_ownership', 'league_roster_positions', 'transactions', 'waiver_claims', 'waiver_priority'] loop
    execute format('select count(*) from (select 1 from %I where league_id = $1 and manager_id = $2 limit 1) s', v_t)
      into v_n using p_league_id, p_new_manager_id;
    if v_n > 0 then v_conflicts := v_conflicts || v_t; end if;
  end loop;
  if exists (select 1 from league_matchups where league_id = p_league_id
             and (manager_id_a = p_new_manager_id or manager_id_b = p_new_manager_id or winner_manager_id = p_new_manager_id)) then
    v_conflicts := v_conflicts || 'league_matchups'::text;
  end if;
  if array_length(v_conflicts, 1) > 0 then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '新玩家在這個聯盟的部分資料表已經有資料，無法移轉', 'conflictedTables', to_jsonb(v_conflicts));
  end if;

  -- 只刪除的表
  delete from draft_queues where league_id = p_league_id and manager_id = p_old_manager_id;
  get diagnostics v_n = row_count;
  v_results := v_results || jsonb_build_object('table', 'draft_queues', 'affectedRows', v_n, 'action', 'delete');
  delete from draft_roster_assignments where league_id = p_league_id and manager_id = p_old_manager_id;
  get diagnostics v_n = row_count;
  v_results := v_results || jsonb_build_object('table', 'draft_roster_assignments', 'affectedRows', v_n, 'action', 'delete');
  delete from watched_players where league_id = p_league_id and manager_id = p_old_manager_id;
  get diagnostics v_n = row_count;
  v_results := v_results || jsonb_build_object('table', 'watched_players', 'affectedRows', v_n, 'action', 'delete');

  -- 對戰表（三個欄位）
  select count(*) into v_n from league_matchups where league_id = p_league_id
    and (manager_id_a = p_old_manager_id or manager_id_b = p_old_manager_id or winner_manager_id = p_old_manager_id);
  update league_matchups set manager_id_a = p_new_manager_id where league_id = p_league_id and manager_id_a = p_old_manager_id;
  update league_matchups set manager_id_b = p_new_manager_id where league_id = p_league_id and manager_id_b = p_old_manager_id;
  update league_matchups set winner_manager_id = p_new_manager_id where league_id = p_league_id and winner_manager_id = p_old_manager_id;
  v_results := v_results || jsonb_build_object('table', 'league_matchups', 'affectedRows', v_n, 'action', 'update');

  -- 其餘表：manager_id 直接換
  foreach v_t in array array['draft_picks', 'league_player_ownership', 'league_roster_positions', 'transactions', 'waiver_claims', 'waiver_priority'] loop
    execute format('update %I set manager_id = $1 where league_id = $2 and manager_id = $3', v_t)
      using p_new_manager_id, p_league_id, p_old_manager_id;
    get diagnostics v_n = row_count;
    v_results := v_results || jsonb_build_object('table', v_t, 'affectedRows', v_n);
  end loop;

  -- 成員資料：換人並重設個人資料
  update league_members
  set manager_id = p_new_manager_id, nickname = coalesce(v_new_name, p_new_manager_id::text), joined_at = now(), role = 'member'
  where league_id = p_league_id and manager_id = p_old_manager_id;
  get diagnostics v_n = row_count;
  v_results := v_results || jsonb_build_object('table', 'league_members', 'affectedRows', v_n, 'action', 'reset_profile');

  return jsonb_build_object('ok', true, 'updated_tables', v_results);
end;
$$;

revoke all on function public.transfer_league_manager(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.transfer_league_manager(uuid, uuid, uuid) to service_role;

create or replace function public.accept_league_transfer_request(p_request_id uuid, p_manager_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req league_transfer_requests%rowtype;
  v_res jsonb;
begin
  select * into v_req from league_transfer_requests where id = p_request_id for update;
  if not found or v_req.new_manager_id is distinct from p_manager_id then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到這個移轉請求');
  end if;
  if v_req.status <> 'pending' then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這個移轉請求已經處理過了', 'request_status', v_req.status);
  end if;
  if v_req.expires_at <= now() then
    update league_transfer_requests set status = 'expired', responded_at = now() where id = p_request_id;
    return jsonb_build_object('ok', false, 'status', 410, 'error', '這個移轉請求已經過期，請聯盟管理員重新送出', 'request_status', 'expired');
  end if;

  v_res := public.transfer_league_manager(v_req.league_id, v_req.old_manager_id, v_req.new_manager_id);

  if coalesce((v_res ->> 'ok')::boolean, false) then
    update league_transfer_requests set status = 'accepted', responded_at = now() where id = p_request_id;
    return v_res || jsonb_build_object('league_id', v_req.league_id);
  end if;

  -- 移轉的檢查沒過（transfer_league_manager 回 ok:false 時沒有寫入任何資料）：這筆請求已經無法完成
  update league_transfer_requests
     set status = 'failed', responded_at = now(), failure_reason = left(coalesce(v_res ->> 'error', '移轉失敗'), 500)
   where id = p_request_id;
  return v_res || jsonb_build_object('request_status', 'failed');
end;
$$;

revoke all on function public.accept_league_transfer_request(uuid, uuid) from public, anon, authenticated;
grant execute on function public.accept_league_transfer_request(uuid, uuid) to service_role;

drop function if exists public.offline_draft_start(uuid, uuid, uuid[], uuid[]);
drop function if exists public.offline_draft_save(uuid, uuid, uuid, int, jsonb);
drop function if exists public.offline_draft_submit(uuid, uuid, uuid, int);
drop function if exists public.offline_draft_discard(uuid, uuid, uuid, int);
drop function if exists public._offline_draft_state_error(uuid, uuid, int);
drop function if exists public._offline_draft_entries_json(uuid);
drop function if exists public._offline_draft_violations(uuid, int, jsonb, text);
drop function if exists public._offline_draft_entries_ok(jsonb);

notify pgrst, 'reload schema';

delete from public.schema_migrations where version = '20270180_offline_draft_functions';
