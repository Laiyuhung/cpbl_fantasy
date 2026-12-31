-- #503／#511 手動登錄選秀 P2：選秀方式的設定模型、解除鎖定的缺口、即時選秀專用路徑的防線與固定取鎖順序。可重複執行。
-- 設計：docs/design/offline-draft.md 2.2、2.5、2.5.1、2.5.2、2.8、4（P2）。
-- 還原：supabase/rollbacks/rollback_manual_draft_settings.sql
-- 前置：必須先套用 20270177_finish_draft_function.sql（以及它要求的 20270171）、20270176、20270173；沒套用會在最前面明確報錯。
--
-- 改了什麼
--   1. league_settings.manual_draft_deadline timestamptz（新欄位，只有手動登錄用；線上即時選秀存 null）。
--   2. league_settings.draft_type 加 check 約束：null、'Live Draft'、'Manual Entry'（決定 5.14）。
--      套用前先檢查既有資料，有其他值就報錯並列出筆數，不會半途失敗。
--   3. unfinalize_league_teams(聯盟, 操作者)：取代網站直接刪 league_finalized_status。取 league_join 鎖，鎖內重查：
--      狀態必須 pre-draft，已有籤表（draft_picks）就拒絕（409 DRAFT_EXISTS）。修正「已有籤表還能解除鎖定」的缺口（決定 5.12）。
--      p_actor 目前沒有用到（P3 的登錄草稿檢查與稽核會用），先放進簽章，之後不必再改簽章。
--   4. _draft_build_picks(聯盟, 輪數, 第 1 輪順序, 整份序列)：從 draft_init 抽出「檢查序列、寫入空籤表」的部分，內容逐字相同；
--      不取鎖、不檢查選秀方式；revoke all，任何角色都不能直接呼叫，只給 security definer 的函式在內部用（P3 的開始登錄也會用）。
--   5. draft_init：取鎖順序改成 league_join → draft_tick；鎖內重查「已鎖定隊伍」（原本只在網站檢查）；
--      手動登錄聯盟回 409 MANUAL_ENTRY_LEAGUE。其餘（參數檢查、籤表、狀態、draft_order_decided_at、第 1 順位時限、回傳）與 20270172 相同。
--   6. draft_make_pick：拿到 draft_tick 鎖之後，手動登錄聯盟回 409 MANUAL_ENTRY_LEAGUE；其餘與 20270126 逐字相同。
--      沒有加「狀態必須是 drafting now」：文件說確認不到正當流程時只加 draft_type 檢查，採保守做法。
--   7. draft_tick_league：拿到鎖之後，手動登錄聯盟回 'manual_entry'（第二道防線）；其餘與 20261120 逐字相同。
--   8. draft_reorder：取鎖順序改成 league_join → draft_tick；其餘與 20270173 逐字相同。
--   9. auto_generate_draft_picks（以 20270176 為基底，保留 4a-0 段）：不處理手動登錄聯盟；依 league_id 排序；
--      每個聯盟先取 league_join → draft_tick 再重查一次條件，條件不再成立就跳過（#524 審查 ③）。
--  10. 觸發器 league_settings_draft_guard_trg：已經有籤表時，不能再修改 draft_type（#524 審查 ②）。
--      P3 會擴充同一支觸發器函式，加上「登錄草稿存在時鎖定其他設定」。
--
-- 為什麼不會死鎖：所有函式都照 league_transfer → league_join → draft_tick 的順序取鎖，只會往後取（設計文件 2.5.2）。
--   draft_make_pick、draft_tick_league 只取 draft_tick；finalize／join／remove 只取 league_join；沒有函式先取 draft_tick 再取 league_join。
--
-- 套用順序：網站程式在 migration 沒套用前也能運作——
--   · 解除鎖定：unfinalize_league_teams 不存在時退回原本的直接刪除，但會先檢查有沒有籤表（網站端）。
--   · manual_draft_deadline：沒有值（線上即時選秀）而且原本也沒有值時不送這個欄位，欄位還不存在也不會失敗。
--   · 「手動登錄」在 P5 之前不會出現在建立與編輯表單，伺服器也只接受目前可選的選秀方式。

do $$
begin
  if not exists (select 1 from public.schema_migrations where version = '20270177_finish_draft_function') then
    raise exception '請先套用 20270177_finish_draft_function.sql';
  end if;
  if not exists (select 1 from public.schema_migrations where version = '20270176_auto_generate_clear_stale_waiver') then
    raise exception '請先套用 20270176_auto_generate_clear_stale_waiver.sql';
  end if;
  if not exists (select 1 from public.schema_migrations where version = '20270173_draft_reorder_changed') then
    raise exception '請先套用 20270173_draft_reorder_changed.sql';
  end if;
end $$;

-- ── 1. 登錄期限欄位 ──
alter table public.league_settings add column if not exists manual_draft_deadline timestamptz;
comment on column public.league_settings.manual_draft_deadline is '手動登錄選秀的登錄期限（台灣時間當日 23:59 的時間點）；線上即時選秀為 null';

-- ── 2. draft_type 約束 ──
do $$
declare
  v_bad int;
begin
  select count(*) into v_bad from public.league_settings
  where draft_type is not null and draft_type not in ('Live Draft', 'Manual Entry');
  if v_bad > 0 then
    raise exception '有 % 個聯盟的 draft_type 不是 Live Draft／Manual Entry，請先修正資料再套用', v_bad;
  end if;
end $$;
alter table public.league_settings drop constraint if exists league_settings_draft_type_check;
alter table public.league_settings add constraint league_settings_draft_type_check
  check (draft_type is null or draft_type in ('Live Draft', 'Manual Entry'));

-- ── 3. 解除鎖定 ──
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

-- ── 4. 建立空籤表（從 draft_init 抽出，只給 security definer 函式在內部呼叫）──
create or replace function public._draft_build_picks(p_league_id uuid, p_total_rounds int, p_manager_order uuid[], p_pick_sequence uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teams int := coalesce(array_length(p_manager_order, 1), 0);
  v_members uuid[];
  v_r int;
begin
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

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public._draft_build_picks(uuid, int, uuid[], uuid[]) from public, anon, authenticated, service_role;

-- ── 5. draft_init ──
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
  v_draft_type text;
  v_built jsonb;
begin
  if v_teams = 0 or p_total_rounds is null or p_total_rounds < 1 or p_total_rounds > 100 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀參數不正確');
  end if;

  -- 取鎖順序固定為 league_join → draft_tick（與 unfinalize_league_teams、auto_generate_draft_picks 相同，#503 P2）
  perform pg_advisory_xact_lock(hashtextextended('league_join:' || p_league_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));

  if exists (select 1 from draft_picks where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀順序已經產生過了', 'code', 'DRAFT_EXISTS');
  end if;

  select live_draft_time, live_draft_pick_time, draft_type into v_start, v_picktime, v_draft_type from league_settings where league_id = p_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '找不到設定');
  end if;
  if v_draft_type = 'Manual Entry' then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '手動登錄聯盟請用「開始登錄」，不能產生線上選秀順序', 'code', 'MANUAL_ENTRY_LEAGUE');
  end if;
  -- 鎖內重查「已鎖定隊伍」（原本只在網站檢查；解除鎖定也取 league_join，所以這裡看到的一定是最新狀態）
  if not exists (select 1 from league_finalized_status where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '聯盟必須先鎖定隊伍名單，才能產生選秀順序', 'code', 'NOT_FINALIZED');
  end if;

  v_built := public._draft_build_picks(p_league_id, p_total_rounds, p_manager_order, p_pick_sequence);
  if not coalesce((v_built ->> 'ok')::boolean, false) then
    return v_built;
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

revoke all on function public.draft_init(uuid, int, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.draft_init(uuid, int, uuid[], uuid[]) to service_role;

-- ── 6. draft_make_pick（與 20270126 逐字相同，只多手動登錄防線）──
create or replace function public.draft_make_pick(p_league_id uuid, p_manager_id uuid, p_player_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur draft_picks%rowtype;
  v_limit_text text;
  v_picktime text;
  v_limit int;
  v_next uuid;
  v_foreign_count int;
  v_is_foreign boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));
  -- 手動登錄聯盟沒有選秀室，不能從這裡選人（#503 P2，20270178）
  if exists (select 1 from league_settings where league_id = p_league_id and draft_type = 'Manual Entry') then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '手動登錄聯盟沒有線上選秀，不能在選秀室選人', 'code', 'MANUAL_ENTRY_LEAGUE');
  end if;

  select * into v_cur from draft_picks
  where league_id = p_league_id and player_id is null
  order by pick_number asc limit 1
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '選秀目前不在進行中，或已經結束');
  end if;
  if v_cur.manager_id <> p_manager_id then
    return jsonb_build_object('ok', false, 'status', 403, 'error', '還沒輪到你選秀');
  end if;

  if exists (select 1 from draft_picks where league_id = p_league_id and player_id = p_player_id) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '這位球員已經被選走了');
  end if;
  if not exists (select 1 from player_list where player_id = p_player_id) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '找不到這位球員');
  end if;

  select foreigner_active_limit, live_draft_pick_time into v_limit_text, v_picktime from league_settings where league_id = p_league_id;
  -- 外籍上限：只有設定成數字才限制（'No limit' 之類的文字不限制），規則與 draft/pick route 相同
  if v_limit_text is not null and btrim(v_limit_text) ~ '^\d+$' then
    v_limit := btrim(v_limit_text)::int;
    select identity = 'foreigner' into v_is_foreign from player_list where player_id = p_player_id;
    if coalesce(v_is_foreign, false) then
      select count(*) into v_foreign_count
      from draft_picks dp join player_list pl on pl.player_id = dp.player_id
      where dp.league_id = p_league_id and dp.manager_id = p_manager_id and pl.identity = 'foreigner';
      if v_foreign_count >= v_limit then
        return jsonb_build_object('ok', false, 'status', 400, 'error', '外籍球員已達上限（' || v_limit || '），不能再選外籍球員');
      end if;
    end if;
  end if;

  update draft_picks set player_id = p_player_id, picked_at = now(), is_auto_picked = false
  where pick_id = v_cur.pick_id and player_id is null;
  if not found then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這一順位已經被其他請求完成了');
  end if;

  -- 下一位的時限（和選人在同一個交易；選完最後一順位就沒有下一位）
  select pick_id into v_next from draft_picks
  where league_id = p_league_id and player_id is null
  order by pick_number asc limit 1;
  if v_next is not null then
    update draft_picks set deadline = now() + make_interval(secs => public.draft_pick_duration_seconds(v_picktime))
    where pick_id = v_next;
  end if;

  return jsonb_build_object('ok', true, 'pick_id', v_cur.pick_id, 'pick_number', v_cur.pick_number);
end;
$$;

revoke all on function public.draft_make_pick(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.draft_make_pick(uuid, uuid, uuid) to service_role;

-- ── 7. draft_tick_league（與 20261120 逐字相同，只多手動登錄防線）──
create or replace function public.draft_tick_league(p_league_id uuid, p_engage boolean default false)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status   text;
  v_start    timestamptz;
  v_picktime text;
  v_total    integer;
  v_remain   integer;
  v_cur      public.draft_picks%rowtype;
  v_dur      integer;
  v_last     timestamptz;
  v_pid      uuid;
  v_qid      uuid;
  v_rows     integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));
  -- 手動登錄聯盟不跑自動選秀（現在靠 live_draft_time 為 NULL 自然略過；這是第二道防線，#503 P2，20270178）
  if exists (select 1 from public.league_settings where league_id = p_league_id and draft_type = 'Manual Entry') then
    return 'manual_entry';
  end if;

  select ls.status, s.live_draft_time, s.live_draft_pick_time
    into v_status, v_start, v_picktime
  from public.league_statuses ls
  join public.league_settings s on s.league_id = ls.league_id
  where ls.league_id = p_league_id;
  if not found then return 'no_league'; end if;

  select count(*), count(*) filter (where player_id is null) into v_total, v_remain
  from public.draft_picks where league_id = p_league_id;
  if v_total = 0 then return 'no_picks'; end if;
  if v_remain = 0 then return 'complete'; end if;
  if v_start is null or now() < v_start then return 'not_started'; end if;
  if v_status not in ('pre-draft', 'drafting now') then return 'not_in_draft'; end if;

  if v_status = 'pre-draft' then
    update public.league_statuses set status = 'drafting now' where league_id = p_league_id;
  end if;

  select * into v_cur from public.draft_picks
  where league_id = p_league_id and player_id is null
  order by pick_number asc
  limit 1
  for update;
  if not found then return 'complete'; end if;

  v_dur := public.draft_pick_duration_seconds(v_picktime);

  -- 第 1 順位的時限一律 = 目前的選秀開始時間 + 每順位時間。
  -- 時限是在產生選秀順序時就寫入的，之後選秀時間被改過，舊時限會留著：
  -- 往後改 → 倒數跳出幾小時；往前改 → 舊時限已過，一開始就被自動選走。
  if v_remain = v_total then
    if v_cur.deadline is distinct from v_start + make_interval(secs => v_dur) then
      update public.draft_picks
         set deadline = v_start + make_interval(secs => v_dur)
       where pick_id = v_cur.pick_id;
      v_cur.deadline := v_start + make_interval(secs => v_dur);
    end if;
  elsif v_cur.deadline is null then
    select picked_at into v_last from public.draft_picks
    where league_id = p_league_id and player_id is not null
    order by pick_number desc limit 1;
    update public.draft_picks
       set deadline = coalesce(v_last, now()) + make_interval(secs => v_dur)
     where pick_id = v_cur.pick_id;
    return 'deadline_set';
  end if;

  if v_cur.deadline >= now() then return 'waiting'; end if;

  select o_player_id, o_queue_id into v_pid, v_qid
  from public.draft_choose_player(p_league_id, v_cur.manager_id);
  if v_pid is null then return 'no_player'; end if;

  update public.draft_picks
     set player_id = v_pid, is_auto_picked = true, picked_at = now()
   where pick_id = v_cur.pick_id and player_id is null;
  get diagnostics v_rows = row_count;
  if v_rows = 0 then return 'already_picked'; end if;

  if v_qid is not null then
    delete from public.draft_queues where queue_id = v_qid;
  end if;

  update public.draft_picks
     set deadline = now() + make_interval(secs => v_dur)
   where pick_id = (
     select pick_id from public.draft_picks
     where league_id = p_league_id and player_id is null
     order by pick_number asc limit 1
   );
  return 'auto_picked';
end;
$$;

revoke all on function public.draft_tick_league(uuid, boolean) from public, anon, authenticated;
grant execute on function public.draft_tick_league(uuid, boolean) to service_role;

-- ── 8. draft_reorder（與 20270173 逐字相同，只改取鎖順序）──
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

  -- 取鎖順序固定為 league_join → draft_tick（與 draft_init、unfinalize_league_teams 相同，#503 P2，20270178）
  perform pg_advisory_xact_lock(hashtextextended('league_join:' || p_league_id::text, 0));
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

-- ── 9. auto_generate_draft_picks（以 20270176 為基底，保留 4a-0 段）──
CREATE OR REPLACE FUNCTION public.auto_generate_draft_picks()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$DECLARE
    target_league RECORD;
    manager_ids UUID[];
    total_rounds INT;
    team_count INT;
    r INT; -- loop counter for rounds
    t INT; -- loop counter for teams
    global_pick_count INT;
    current_manager_id UUID;
    pick_duration_seconds INT;
    draft_start_time TIMESTAMPTZ;
    deadline_calc TIMESTAMPTZ;
BEGIN
    -- 1. 迴圈：找出所有符合條件的聯盟
    FOR target_league IN
        SELECT 
            ls.league_id,
            ls.roster_positions,
            ls.live_draft_time,
            ls.live_draft_pick_time,
            COALESCE(ls.draft_order_type, 'snake') AS draft_order_type
        FROM league_settings ls
        JOIN league_finalized_status lfs ON ls.league_id = lfs.league_id
        WHERE ls.live_draft_time IS NOT NULL
          -- 手動登錄聯盟不自動產生籤表（#503 P2，20270178；決定 5.6）
          AND ls.draft_type IS DISTINCT FROM 'Manual Entry'
          -- 條件：選秀時間在未來 12 小時內，且尚未過期
          AND ls.live_draft_time <= (NOW() + INTERVAL '12 hours')
          AND ls.live_draft_time > NOW()
          -- 關鍵條件：確保該聯盟還沒有產生過選秀籤表 (避免重複執行重置)
          AND NOT EXISTS (
              SELECT 1 FROM draft_picks dp WHERE dp.league_id = ls.league_id
          )
        -- 依 league_id 固定順序逐聯盟取鎖（#524 審查 ③；#503 P2，20270178）
        ORDER BY ls.league_id
    LOOP
        -- 1a. 取鎖順序固定為 league_join → draft_tick（與 draft_init、unfinalize_league_teams 相同），
        --     拿到鎖之後重查條件：鎖定前讀到的清單可能已經過期（剛解除鎖定、剛產生籤表、剛改設定）。
        PERFORM pg_advisory_xact_lock(hashtextextended('league_join:' || target_league.league_id::text, 0));
        PERFORM pg_advisory_xact_lock(hashtextextended('draft_tick:' || target_league.league_id::text, 0));
        SELECT
            ls.league_id,
            ls.roster_positions,
            ls.live_draft_time,
            ls.live_draft_pick_time,
            COALESCE(ls.draft_order_type, 'snake') AS draft_order_type
        INTO target_league
        FROM league_settings ls
        JOIN league_finalized_status lfs ON ls.league_id = lfs.league_id
        WHERE ls.league_id = target_league.league_id
          AND ls.live_draft_time IS NOT NULL
          AND ls.draft_type IS DISTINCT FROM 'Manual Entry'
          AND ls.live_draft_time <= (NOW() + INTERVAL '12 hours')
          AND ls.live_draft_time > NOW()
          AND NOT EXISTS (
              SELECT 1 FROM draft_picks dp WHERE dp.league_id = ls.league_id
          );
        IF NOT FOUND THEN
            CONTINUE;
        END IF;

        -- 2. 計算總輪數 (Total Rounds)
        -- 解析 JSONB，加總所有值，但排除含有 'Minor' 的 key
        SELECT COALESCE(SUM(value::int), 0) INTO total_rounds
        FROM jsonb_each_text(target_league.roster_positions)
        WHERE key NOT LIKE '%Minor%' AND key <> 'NA'; -- NA 格（舊資料的鍵叫 Minor）不算選秀輪數

        -- 3. 獲取成員列表 (Manager IDs)
        -- 基準（第 1 輪）順序隨機決定（#511：不再依 joined_at，先加入的人不再固定第 1 順位）；與手動產生的隨機基準順序一致
        SELECT ARRAY_AGG(manager_id ORDER BY random()) INTO manager_ids
        FROM league_members 
        WHERE league_id = target_league.league_id;

        team_count := array_length(manager_ids, 1);
        global_pick_count := 1;

        -- 如果沒有成員或輪數，跳過此聯盟
        IF team_count IS NULL OR total_rounds = 0 THEN
            CONTINUE;
        END IF;

        -- 4. 生成選秀籤表（依聯盟的順位方式）
        --    snake（S型）與 commissioner（盟主決定；自動路徑時盟主還沒排，預設 S型）：奇數輪 1->N、偶數輪 N->1
        --    linear（順序）：每一輪都是 1->N
        FOR r IN 1..total_rounds LOOP
            FOR t IN 1..team_count LOOP
                IF target_league.draft_order_type = 'linear' OR r % 2 <> 0 THEN
                    -- 順序每輪都正序；S型的奇數輪：陣列索引從 1 到 N
                    current_manager_id := manager_ids[t];
                ELSE
                    -- S型的偶數輪：陣列索引從 N 到 1
                    current_manager_id := manager_ids[team_count - t + 1];
                END IF;

                INSERT INTO draft_picks (
                    league_id, 
                    round_number, 
                    pick_number, 
                    manager_id, 
                    is_auto_picked
                ) VALUES (
                    target_league.league_id,
                    r,
                    global_pick_count,
                    current_manager_id,
                    false
                );

                global_pick_count := global_pick_count + 1;
            END LOOP;
        END LOOP;

        -----------------------------------------------------------------------
        -- 4a-0. 先清掉這個聯盟殘留的 Waiver 順位（#532）
        --   走到這裡的聯盟「還沒有籤表」，正常情況下不會有 Waiver 列（寫入 Waiver 的路徑都在產生籤表時或選秀結束後，
        --   唯一會刪籤表的 fn_reset_failed_drafts 會一併刪 Waiver）。若有殘留（例如手動刪了籤表、或已不在聯盟的人的列），
        --   下面逐筆 upsert 會撞上 uniq_league_rank (league_id, rank)（initially immediate），整個呼叫失敗，
        --   同一輪所有聯盟的自動產生都一起回滾。殘留的順位在沒有籤表時沒有意義，直接刪掉再依本次第 1 輪重寫。
        -----------------------------------------------------------------------
        DELETE FROM waiver_priority WHERE league_id = target_league.league_id;

        -----------------------------------------------------------------------
        -- 【新增】 4a. 生成初始讓渡順位 (Waiver Priority)
        -- 邏輯：第一輪順位倒反。Draft Pick 1 為 Waiver Rank N
        -- （manager_ids 就是本次產生的第 1 輪順序；選秀結束時 update_league_lifecycle 的 G-0 會以第 1 輪倒序重寫，規則相同）
        -----------------------------------------------------------------------
        FOR t IN 1..team_count LOOP
            -- manager_ids[1] 是選秀第 1 順位，其 Waiver Rank 應為 team_count (最後)
            -- manager_ids[team_count] 是選秀最後一順位，其 Waiver Rank 應為 1 (最優先)
            INSERT INTO waiver_priority (
                league_id, 
                manager_id, 
                rank
            ) VALUES (
                target_league.league_id,
                manager_ids[t],
                (team_count - t + 1) -- 反轉計算：1->N 變成 N->1
            )
            ON CONFLICT (league_id, manager_id) DO UPDATE 
            SET rank = EXCLUDED.rank, updated_at = NOW();
        END LOOP;
        -----------------------------------------------------------------------

        -- 4b. 重新產生順序＝盟主還沒排（與 draft_init 一致；盟主決定的聯盟用預設 S型）
        UPDATE league_settings
        SET draft_order_decided_at = NULL
        WHERE league_id = target_league.league_id;

        -- 5. 更新聯盟狀態為 'pre-draft'
        UPDATE league_statuses 
        SET status = 'pre-draft' 
        WHERE league_id = target_league.league_id;

        -- 6. 設定第一順位的 Deadline
        IF target_league.live_draft_time IS NOT NULL AND target_league.live_draft_pick_time IS NOT NULL THEN

            -- 解析時間字串 (e.g. "1 Minute", "30 Seconds")
            pick_duration_seconds := 60; -- 預設值

            IF target_league.live_draft_pick_time ILIKE '%second%' THEN
                pick_duration_seconds := COALESCE(NULLIF(regexp_replace(target_league.live_draft_pick_time, '[^0-9]', '', 'g'), '')::int, 30);
            ELSIF target_league.live_draft_pick_time ILIKE '%minute%' THEN
                pick_duration_seconds := COALESCE(NULLIF(regexp_replace(target_league.live_draft_pick_time, '[^0-9]', '', 'g'), '')::int, 1) * 60;
            END IF;

            draft_start_time := target_league.live_draft_time;
            deadline_calc := draft_start_time + (pick_duration_seconds || ' seconds')::INTERVAL;

            -- 更新第一順位
            UPDATE draft_picks
            SET deadline = deadline_calc
            WHERE league_id = target_league.league_id
              AND pick_number = 1;

        END IF;

        RAISE NOTICE 'Generated draft picks for league %', target_league.league_id;
    END LOOP;
END;$function$;

-- ── 10. 已有籤表時不能改選秀方式 ──
-- 觸發器函式不可宣告成 stable／immutable：每個查詢要重新取快照，才看得到剛提交的籤表（P3 的登錄草稿也依賴這一點，設計文件 2.5.3）。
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

notify pgrst, 'reload schema';

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270178_manual_draft_settings') on conflict do nothing;
