-- #511 盟主決定：每一輪都可以自訂順序（維護者 2026-12-31 決定）。可重複執行。
-- 還原：supabase/rollbacks/rollback_draft_reorder_rounds.sql
-- 前置：必須先套用 20270173_draft_reorder_changed.sql（draft_reorder 與 draft_order_decided_at）。
--
-- 新增 draft_reorder_rounds(p_league_id, p_rounds jsonb)：一次儲存「每一輪」的順序。
--   p_rounds：[[manager_id × 隊數] × 輪數]，第 1 個陣列是第 1 輪，依序到最後一輪。
--   只有選秀順位方式是 commissioner（盟主決定）的聯盟可以用；其他方式回 NOT_COMMISSIONER（S型、順序仍用 draft_reorder 調整第 1 輪）。
--   其餘條件與 draft_reorder 完全相同，而且用同一把鎖（draft_tick:<聯盟>）：
--     · 狀態必須是 pre-draft（NOT_PRE_DRAFT）、已經產生順序（NO_ORDER）、沒有人被選走（DRAFT_STARTED）。
--     · 輪數必須等於目前籤表的輪數；每一輪都必須剛好是聯盟成員各一次（每輪每隊恰好一次，所以每隊選到的人數一定相同）。
--   成功時：只更新「真的會變」的籤表列；draft_order_decided_at 設成 clock_timestamp()（盟主已排，順序沒變也算）；
--   回傳格式與 draft_reorder 相同（ok、teams、rounds、updated、changed、changed_picks、saved_at），網站用同一段通知邏輯。
-- 不修改任何既有函式；draft_reorder 不變（它仍然是「調整第 1 輪，其他輪連動」：盟主決定的聯盟若用它，其他輪會被重算成S型）。
-- 套用順序：先部署網站或先套用這支 migration 都安全。
--   · 先部署網站：網站呼叫到不存在的函式時回「尚未啟用」的錯誤，不影響其他功能；
--   · 先套用 migration：舊版網站不會呼叫它。

do $$
begin
  if not exists (select 1 from public.schema_migrations where version = '20270173_draft_reorder_changed') then
    raise exception '請先套用 20270173_draft_reorder_changed.sql';
  end if;
end $$;

create or replace function public.draft_reorder_rounds(p_league_id uuid, p_rounds jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_status text;
  v_type text;
  v_total int;
  v_members uuid[];
  v_teams int;
  v_rounds int;
  v_want int;
  v_round jsonb;
  v_ids uuid[];
  v_changed int;
  v_saved timestamptz;
begin
  if p_rounds is null or jsonb_typeof(p_rounds) <> 'array' or jsonb_array_length(p_rounds) = 0 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '順位資料不正確');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));

  select status::text into v_status from league_statuses where league_id = p_league_id;
  if v_status is distinct from 'pre-draft' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '只有選秀開始前才能調整選秀順位', 'code', 'NOT_PRE_DRAFT');
  end if;

  select coalesce(draft_order_type, 'snake') into v_type from league_settings where league_id = p_league_id;
  if v_type is distinct from 'commissioner' then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '只有「盟主決定」的聯盟可以自訂每一輪的順序', 'code', 'NOT_COMMISSIONER');
  end if;

  select count(*) into v_total from draft_picks where league_id = p_league_id;
  if v_total = 0 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '還沒有產生選秀順序', 'code', 'NO_ORDER');
  end if;
  if exists (select 1 from draft_picks where league_id = p_league_id and player_id is not null) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '已經有球員被選走，不能再調整選秀順位', 'code', 'DRAFT_STARTED');
  end if;

  select array_agg(manager_id order by manager_id) into v_members from league_members where league_id = p_league_id;
  v_teams := coalesce(array_length(v_members, 1), 0);
  if v_teams = 0 or v_total % v_teams <> 0 then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '目前的選秀順序與聯盟成員不一致，請先處理後再調整');
  end if;
  v_want := v_total / v_teams;
  v_rounds := jsonb_array_length(p_rounds);
  if v_rounds <> v_want then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '輪數不正確：需要 ' || v_want || ' 輪，收到 ' || v_rounds || ' 輪', 'code', 'BAD_ROUNDS');
  end if;

  -- 每一輪都必須是聯盟成員各一次
  for i in 0 .. v_rounds - 1 loop
    v_round := p_rounds -> i;
    if jsonb_typeof(v_round) is distinct from 'array' then
      return jsonb_build_object('ok', false, 'status', 400, 'error', '第 ' || (i + 1) || ' 輪的資料不正確', 'code', 'BAD_ROUND');
    end if;
    if jsonb_array_length(v_round) <> v_teams then
      return jsonb_build_object('ok', false, 'status', 400, 'error', '第 ' || (i + 1) || ' 輪的人數不正確', 'code', 'BAD_ROUND');
    end if;
    begin
      select array_agg(x::uuid order by x::uuid) into v_ids from jsonb_array_elements_text(v_round) x;
    exception when others then
      return jsonb_build_object('ok', false, 'status', 400, 'error', '第 ' || (i + 1) || ' 輪有不正確的玩家編號', 'code', 'BAD_ROUND');
    end;
    if v_ids is distinct from v_members then
      return jsonb_build_object('ok', false, 'status', 400, 'error', '第 ' || (i + 1) || ' 輪必須是每位聯盟成員剛好一次', 'code', 'BAD_ROUND');
    end if;
  end loop;

  -- 只更新「真的會變」的列：第 r 輪（1 起算）第 k 位（1 起算）＝ pick_number (r-1)*隊數 + k
  update draft_picks dp
  set manager_id = x.new_manager
  from (
    select (r.ord - 1) * v_teams + e.ord as pick_number, e.val::uuid as new_manager
    from jsonb_array_elements(p_rounds) with ordinality as r(val, ord)
    cross join lateral jsonb_array_elements_text(r.val) with ordinality as e(val, ord)
  ) x
  where dp.league_id = p_league_id
    and dp.pick_number = x.pick_number
    and dp.manager_id is distinct from x.new_manager;
  get diagnostics v_changed = row_count;

  update league_settings set draft_order_decided_at = clock_timestamp() where league_id = p_league_id
  returning draft_order_decided_at into v_saved;

  return jsonb_build_object(
    'ok', true, 'teams', v_teams, 'rounds', v_want, 'updated', v_total,
    'changed', v_changed > 0, 'changed_picks', v_changed, 'saved_at', v_saved::text
  );
end;
$$;

revoke all on function public.draft_reorder_rounds(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.draft_reorder_rounds(uuid, jsonb) to service_role;

comment on function public.draft_reorder_rounds(uuid, jsonb) is '盟主決定：選秀開始前自訂每一輪的順序；與選秀引擎同一把鎖；成功後 draft_order_decided_at 設為現在（#511）';

notify pgrst, 'reload schema';

insert into public.schema_migrations (version) values ('20270183_draft_reorder_rounds') on conflict do nothing;
