-- 還原 20270173_draft_reorder_changed.sql：可重複執行。
--   · draft_reorder 還原成 20270172 的版本（不回傳 changed／saved_at／previous_first_round；無條件更新籤表；draft_order_decided_at 用 now()）。
--   · 簽章不變（draft_reorder(uuid, uuid[])），不會留下兩個同名函式；權限還原成只有 service_role。
-- 網站端看到回傳沒有 changed 欄位時會自動退回舊做法，所以還原後網站不用跟著改。

create or replace function public.draft_reorder(p_league_id uuid, p_manager_order uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teams int := coalesce(array_length(p_manager_order, 1), 0);
  v_status text;
  v_type text;
  v_total int;
  v_members uuid[];
  v_first uuid[];
  v_updated int;
begin
  if v_teams = 0 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '順位資料不正確');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));

  select status::text into v_status from league_statuses where league_id = p_league_id;
  if v_status is distinct from 'pre-draft' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '只有選秀開始前才能調整選秀順位', 'code', 'NOT_PRE_DRAFT');
  end if;

  select count(*) into v_total from draft_picks where league_id = p_league_id;
  if v_total = 0 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '還沒有產生選秀順序', 'code', 'NO_ORDER');
  end if;
  if exists (select 1 from draft_picks where league_id = p_league_id and player_id is not null) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '已經有球員被選走，不能再調整選秀順位', 'code', 'DRAFT_STARTED');
  end if;

  -- 成員集合：傳進來的順序必須不重複、且與聯盟成員、目前第 1 輪的成員完全相同
  select array_agg(manager_id order by manager_id) into v_members from league_members where league_id = p_league_id;
  if (select count(distinct x) from unnest(p_manager_order) x) <> v_teams
     or (select array_agg(x order by x) from unnest(p_manager_order) x) is distinct from v_members then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '順位的成員必須與聯盟成員完全相同（每位玩家一次）');
  end if;
  select array_agg(manager_id order by manager_id) into v_first from draft_picks where league_id = p_league_id and round_number = 1;
  if v_first is distinct from v_members or v_total % v_teams <> 0 then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '目前的選秀順序與聯盟成員不一致，請先處理後再調整');
  end if;

  select coalesce(draft_order_type, 'snake') into v_type from league_settings where league_id = p_league_id;

  -- 調整第 1 輪：linear 每輪同一順序；snake 與 commissioner 其他輪依 S型連動
  update draft_picks dp
  set manager_id = case
    when v_type = 'linear' then
      p_manager_order[((dp.pick_number - 1) % v_teams) + 1]
    else
      p_manager_order[case when dp.round_number % 2 = 0 then v_teams - ((dp.pick_number - 1) % v_teams) else ((dp.pick_number - 1) % v_teams) + 1 end]
  end
  where dp.league_id = p_league_id;
  get diagnostics v_updated = row_count;

  -- 盟主明確儲存過順序（同一個交易：上面任何一步失敗都不會設到）
  update league_settings set draft_order_decided_at = now() where league_id = p_league_id;

  return jsonb_build_object('ok', true, 'teams', v_teams, 'rounds', v_total / v_teams, 'updated', v_updated);
end;
$$;

revoke all on function public.draft_reorder(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.draft_reorder(uuid, uuid[]) to service_role;

comment on function public.draft_reorder(uuid, uuid[]) is '選秀開始前調整順位（第 1 輪順序）；與選秀引擎同一把鎖；成功後 draft_order_decided_at 設為現在（#503、#511）';

notify pgrst, 'reload schema';

delete from public.schema_migrations where version = '20270173_draft_reorder_changed';
