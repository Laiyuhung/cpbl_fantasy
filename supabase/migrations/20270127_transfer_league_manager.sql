-- #115：換聯盟經理人改成一個 SQL 函式（單一交易）。
--
-- 舊做法（admin/leagues/[leagueId]/transfer-manager route）：約 10 張表一張一張更新，失敗時用手寫的「補償回滾」，
--   回滾本身失敗只記 log，會留下一半換了、一半沒換的聯盟。
-- 新做法：transfer_league_manager(聯盟, 原經理人, 新經理人) 在一個交易內完成；任何一步失敗，整個交易自動回滾，不需要補償程式。
--
-- 做的事與 route 完全相同：
--   · 刪除原經理人在這個聯盟的 draft_queues、draft_roster_assignments、watched_players
--   · league_matchups 的 manager_id_a／manager_id_b／winner_manager_id 換成新經理人
--   · draft_picks、league_player_ownership、league_roster_positions、transactions、waiver_claims、waiver_priority 的 manager_id 換成新經理人
--   · league_members 那一列：manager_id 換成新經理人、暱稱用新經理人名稱、joined_at 重設為現在、角色重設為 member
-- 檢查（訊息與 route 相同）：原玩家是成員且不是 Commissioner、新玩家存在且還不是成員、新玩家在各表都沒有資料。
--
-- 只新增函式；可重複執行。route 之後再改用 .rpc，在那之前行為完全不變。
-- 權限檢查（誰能執行）仍在 route；#175 要加的「副管理員不能轉走另一位副管理員」「被加入的人要同意」之後在 route 加。
-- 回傳 jsonb：{ ok: true, updated_tables: [{ table, affectedRows, action? }] } 或 { ok: false, error, status, conflictedTables? }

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

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270127_transfer_league_manager') on conflict do nothing;
