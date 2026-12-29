-- #521 審查（必修 1）：draft_reorder 回傳「這次儲存有沒有真的改變順位」與「儲存時間」。可重複執行。
-- 還原：supabase/rollbacks/rollback_draft_reorder_changed.sql
--
-- 為什麼：
--   順位調整成功後，網站要通知其他成員「選秀順位已調整」。以前網站分三次查詢完成：先讀舊的第 1 輪順序、呼叫 draft_reorder、再讀
--   draft_order_decided_at 當通知去重鍵。這三步不在同一個交易，兩個請求交錯時會：
--     · 兩個請求同時把 A 改成 B → 各自讀到舊順序 A，都判定「有改變」→ 通知 2 次（應該只有 1 次，第二次其實沒有改變任何東西）；
--     · 請求 1 把 A 改成 B，請求 2 在請求 1 完成之前就讀了舊順序（A），隨後把順序改回 A → 請求 2 拿「舊順序＝A」比「新順序＝A」，
--       判定「沒有變」→ 只通知 1 次（應該 2 次：A→B、B→A 都是真的改變），而且回傳 unchanged: true 的誤判。
--   正確做法：由 draft_reorder 在「已經拿到鎖」的交易內，比較修改前後的籤表，直接回傳 changed 與 saved_at，網站依回傳值決定通知。
--   同一把鎖保證兩次調整一定一前一後執行，後一個請求看到的「修改前」就是前一個請求的結果。
--
-- 改了什麼（只有 draft_reorder 一支函式；簽章不變，不會留下兩個同名函式）：
--   1. 更新 draft_picks 時只改「真的會變」的列（manager_id is distinct from 新值），並數出實際改了幾列（changed_picks）。
--      changed = 有任何一個順位的玩家改變（比第 1 輪順序更嚴格：snake／commissioner／linear 的其他輪由第 1 輪連動，
--      若原本其他輪就和設定的方式不一致——例如自動產生籤表時一律是 S型——儲存時被修正也算「有改變」，成員值得被通知）。
--      沒有改變的列不會被寫入（少一次 draft_picks 更新、少觸發一次該表上的 trigger）。
--   2. draft_order_decided_at 改用 clock_timestamp()（原本是 now()＝交易開始時間）：
--      維護者的規格是「盟主明確儲存過順序＝已排」，所以即使順序沒有變，按下儲存也要設定；用 clock_timestamp() 讓兩個依序執行的請求
--      一定得到不同、遞增的儲存時間（now() 是交易「開始」時間，後執行的請求可能比先執行的更早開始，時間反而比較小）。
--   3. 回傳 jsonb 多了：changed（boolean）、changed_picks（改了幾個順位）、saved_at（draft_order_decided_at 的新值，文字）、
--      previous_first_round（修改前第 1 輪的 manager_id 陣列，僅供除錯）。原有欄位（ok、teams、rounds、updated、…）全部保留，意思不變
--      （updated 仍是籤表總筆數）。驗證失敗時的回傳（ok:false、status、error、code）完全不變，而且都在設定 draft_order_decided_at 之前。
--   權限與 20270172 相同：security definer、search_path=public、只有 service_role 能執行。
-- 套用順序：先部署網站或先套用這支 migration 都安全。
--   · 先部署網站：網站看到回傳沒有 changed 欄位（舊函式）時，退回舊做法（先讀舊順序、事後讀儲存時間），行為與部署前相同。
--   · 先套用 migration：舊版網站只讀 ok、teams、rounds，多出來的欄位會被忽略。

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
  v_prev uuid[];
  v_changed int;
  v_saved timestamptz;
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

  -- 修改前的第 1 輪順序（僅供除錯，放在回傳裡）
  select array_agg(manager_id order by pick_number) into v_prev from draft_picks where league_id = p_league_id and round_number = 1;

  -- 調整第 1 輪：linear 每輪同一順序；snake 與 commissioner 其他輪依 S型連動。只更新「真的會變」的列。
  update draft_picks dp
  set manager_id = x.new_manager
  from (
    select q.pick_number,
           case
             when v_type = 'linear' then
               p_manager_order[((q.pick_number - 1) % v_teams) + 1]
             else
               p_manager_order[case when q.round_number % 2 = 0 then v_teams - ((q.pick_number - 1) % v_teams) else ((q.pick_number - 1) % v_teams) + 1 end]
           end as new_manager
    from draft_picks q
    where q.league_id = p_league_id
  ) x
  where dp.league_id = p_league_id
    and dp.pick_number = x.pick_number
    and dp.manager_id is distinct from x.new_manager;
  get diagnostics v_changed = row_count;

  -- 盟主明確儲存過順序（同一個交易：上面任何一步失敗都不會設到）。順序沒變也算「已排」。
  update league_settings set draft_order_decided_at = clock_timestamp() where league_id = p_league_id
  returning draft_order_decided_at into v_saved;

  return jsonb_build_object(
    'ok', true, 'teams', v_teams, 'rounds', v_total / v_teams, 'updated', v_total,
    'changed', v_changed > 0, 'changed_picks', v_changed, 'saved_at', v_saved::text,
    'previous_first_round', to_jsonb(v_prev)
  );
end;
$$;

revoke all on function public.draft_reorder(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.draft_reorder(uuid, uuid[]) to service_role;

comment on function public.draft_reorder(uuid, uuid[]) is '選秀開始前調整順位（第 1 輪順序）；與選秀引擎同一把鎖；回傳 changed／saved_at 供網站決定通知；成功後 draft_order_decided_at 設為現在（#503、#511、#521）';

notify pgrst, 'reload schema';

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270173_draft_reorder_changed') on conflict do nothing;
