-- #503、#511：選秀順位方式（S型／順序／盟主決定）與選秀開始前手動調整順位。可重複執行。
-- 還原：supabase/rollbacks/rollback_draft_order_types.sql
--
-- 內容
--   1. league_settings.draft_order_type text not null default 'snake'（check：snake／linear／commissioner）。既有聯盟全部是 snake，行為不變。
--        · snake（S型）：奇數輪 1→N、偶數輪 N→1；linear（順序）：每輪都是 1→N；
--        · commissioner（盟主決定）：第 1 輪由盟主排，之後各輪依 S型；盟主沒有排序時預設就是 S型。
--      league_settings.draft_order_decided_at timestamptz：盟主明確儲存過順序的時間（null＝還沒排）。由伺服器維護（產生順序時清成 null、
--      調整順位成功時設成現在），不是使用者在設定頁填的欄位。
--   2. draft_init 多一個最後的參數 p_pick_sequence uuid[] default null：
--        · 不給（null）：與原本完全相同（S型、用 p_manager_order）。snake 與 commissioner 都走這條。
--        · 有給：檢查長度 = 隊數 × 輪數、每輪每位成員剛好一次、成員等於 league_members，再照序列寫入 draft_picks（網站端用純函式算好，目前用在 linear）。
--          其餘（鎖、狀態、第 1 順位時限）不變。
--        · 產生順序時把 draft_order_decided_at 清成 null（重新產生視為盟主還沒排）。
--      ⚠ 函式多一個參數時，create or replace 會變成「另一個同名函式（overload）」而不是取代舊的；舊簽章 draft_init(uuid, int, uuid[]) 會留著，
--        PostgREST 用名稱呼叫時會有歧義。所以這裡先 drop 舊簽章，再建立新簽章並重新授權（只有 service_role）。新簽章的第 4 個參數有預設值，
--        舊版網站程式用三個具名參數（p_league_id、p_total_rounds、p_manager_order）呼叫仍然可以。
--   3. draft_reorder(p_league_id, p_manager_order)：選秀開始前調整順位（第 1 輪的順序）。
--        · 與 draft_tick_league／draft_init／draft_make_pick 同一把鎖（'draft_tick:' || 聯盟），在同一個交易內檢查條件並更新 draft_picks.manager_id。
--        · 條件：聯盟狀態是 pre-draft、順序已產生、沒有任何一筆已選球員；成員集合必須與 league_members 完全相同。
--        · 調整第 1 輪的順序：linear 其他輪同一順序；snake 與 commissioner 其他輪依 S型連動。
--        · 成功後把 draft_order_decided_at 設成現在（盟主決定的聯盟＝「盟主已排」；其他方式也記錄，但只有盟主決定會用到）。
--        · 不動 deadline：第 1 順位的時限是「選秀開始時間 + 每順位時間」，與誰在第 1 順位無關。
--        · 回傳 jsonb { ok, status, error, code? }，格式與 draft_init 一致。只有 service_role 能執行。
-- 套用順序：先部署網站或先套用這支 migration 都安全。
--   · 先部署網站：S型聯盟（所有既有聯盟）建立、編輯與產生順序都不送 draft_order_type、也不送 p_pick_sequence，行為與現在完全相同；
--     選順序或盟主決定會失敗（欄位或函式還不存在），套用 migration 後就可以。
--   · 先套用 migration：舊版網站呼叫 draft_init 用三個參數，第 4 個參數取預設值（null）＝舊行為。
-- 注意：自動產生籤表的 auto_generate_draft_picks（選秀前 12 小時的排程）不在這支 migration：它目前一律產生 S型（依加入先後），
--   不會照 draft_order_type；#511 的後續 PR 會讓它依順位方式與「盟主已排」產生。

alter table public.league_settings
  add column if not exists draft_order_type text not null default 'snake';

alter table public.league_settings
  add column if not exists draft_order_decided_at timestamptz;

alter table public.league_settings drop constraint if exists league_settings_draft_order_type_check;
alter table public.league_settings
  add constraint league_settings_draft_order_type_check check (draft_order_type in ('snake', 'linear', 'commissioner'));

comment on column public.league_settings.draft_order_type is '選秀順位方式：snake S型（預設）、linear 順序、commissioner 盟主決定（#503、#511）';
comment on column public.league_settings.draft_order_decided_at is '盟主明確儲存過選秀順序的時間；null＝還沒排（盟主決定的聯盟會用預設 S型）。由伺服器維護（#511）';

-- 舊簽章（三個參數）先拿掉，避免留下兩個同名函式
drop function if exists public.draft_init(uuid, integer, uuid[]);
-- 第一版（有第三個參數 p_pick_sequence）若曾套用過也拿掉
drop function if exists public.draft_reorder(uuid, uuid[], uuid[]);

create or replace function public.draft_init(p_league_id uuid, p_total_rounds int, p_manager_order uuid[], p_pick_sequence uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teams int := coalesce(array_length(p_manager_order, 1), 0);
  v_start timestamptz;
  v_picktime text;
  v_members uuid[];
  v_r int;
begin
  if v_teams = 0 or p_total_rounds is null or p_total_rounds < 1 or p_total_rounds > 100 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀參數不正確');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));

  if exists (select 1 from draft_picks where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀順序已經產生過了', 'code', 'DRAFT_EXISTS');
  end if;

  select live_draft_time, live_draft_pick_time into v_start, v_picktime from league_settings where league_id = p_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '找不到設定');
  end if;

  if p_pick_sequence is null then
    -- 與原本完全相同：S型
    insert into draft_picks (league_id, round_number, pick_number, manager_id, is_auto_picked)
    select p_league_id, r, (r - 1) * v_teams + i + 1,
           p_manager_order[case when r % 2 = 0 then v_teams - i else i + 1 end],
           false
    from generate_series(1, p_total_rounds) r, generate_series(0, v_teams - 1) i;
  else
    -- 網站端算好的整份序列：長度、成員、每輪每人剛好一次都要通過
    if array_length(p_pick_sequence, 1) is distinct from v_teams * p_total_rounds then
      return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀順序長度不正確');
    end if;
    select array_agg(manager_id order by manager_id) into v_members from league_members where league_id = p_league_id;
    if v_members is null or (select array_agg(x order by x) from unnest(p_manager_order) x) is distinct from v_members then
      return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀順序的成員與聯盟成員不一致');
    end if;
    for v_r in 1..p_total_rounds loop
      if (select array_agg(x order by x) from unnest(p_pick_sequence[(v_r - 1) * v_teams + 1 : v_r * v_teams]) x) is distinct from v_members then
        return jsonb_build_object('ok', false, 'status', 400, 'error', '第 ' || v_r || ' 輪不是每位玩家剛好一次');
      end if;
    end loop;
    insert into draft_picks (league_id, round_number, pick_number, manager_id, is_auto_picked)
    select p_league_id, ((i - 1) / v_teams) + 1, i, p_pick_sequence[i], false
    from generate_series(1, v_teams * p_total_rounds) i;
  end if;

  update league_statuses set status = 'pre-draft' where league_id = p_league_id;

  -- 重新產生順序＝盟主還沒排（盟主決定的聯盟會用預設 S型）
  update league_settings set draft_order_decided_at = null where league_id = p_league_id;

  -- 第 1 順位時限 = 選秀開始時間 + 每順位時間（與 draft_tick_league 的規則相同）
  if v_start is not null and v_picktime is not null then
    update draft_picks set deadline = v_start + make_interval(secs => public.draft_pick_duration_seconds(v_picktime))
    where league_id = p_league_id and pick_number = 1;
  end if;

  return jsonb_build_object('ok', true, 'teams', v_teams, 'rounds', p_total_rounds, 'total_picks', v_teams * p_total_rounds);
end;
$$;

-- 選秀開始前調整順位（第 1 輪的順序）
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

revoke all on function public.draft_init(uuid, int, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.draft_init(uuid, int, uuid[], uuid[]) to service_role;
revoke all on function public.draft_reorder(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.draft_reorder(uuid, uuid[]) to service_role;

comment on function public.draft_init(uuid, int, uuid[], uuid[]) is '產生選秀順序：不給 p_pick_sequence＝S型；給了＝照整份序列寫入（順序方式由網站端算好）。產生時 draft_order_decided_at 清成 null（#503、#511）';
comment on function public.draft_reorder(uuid, uuid[]) is '選秀開始前調整順位（第 1 輪順序）；與選秀引擎同一把鎖；成功後 draft_order_decided_at 設為現在（#503、#511）';

notify pgrst, 'reload schema';

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270172_draft_order_types') on conflict do nothing;
