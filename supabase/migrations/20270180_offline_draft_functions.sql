-- #503／#511 手動登錄選秀 P3：登錄草稿的資料庫函式、設定觸發器、解除鎖定與隊伍移轉的鎖內檢查。可重複執行。
-- 設計：docs/design/offline-draft.md 2.5、2.5.2、2.5.3、2.6、2.7、3.1、3.2。網站端（API、畫面）在之後的 PR。
-- 還原：supabase/rollbacks/rollback_offline_draft_functions.sql
-- 前置：必須先套用 20270179_offline_draft_tables.sql（以及它要求的 20270178、20270177）；沒套用會在最前面明確報錯。
--
-- 新函式（都是 security definer、只給 service_role，回傳 jsonb { ok, status, error, code?, ... }）
--   offline_draft_start(聯盟, 操作者, 第 1 輪順序, 整份序列)   開始登錄：建空籤表（_draft_build_picks）與草稿列，回傳新的 draft_id
--   offline_draft_save(聯盟, 操作者, draft_id, revision, 內容)  儲存草稿：整份取代；有任何違規就整份拒絕（R8），回傳全部違規
--   offline_draft_submit(聯盟, 操作者, draft_id, revision)      送出：再驗證一次（含 R9 每隊剛好 rounds 人、R10 球員仍可選），
--                                                               寫入 draft_picks（先刪空籤表再一次 insert，不觸發「輪到你選秀」），
--                                                               同一個交易呼叫 finish_draft_for_league（決定 5.1 的 B2）
--   offline_draft_discard(聯盟, 操作者, draft_id, revision)     放棄草稿：刪草稿列（內容一起刪）、空籤表；稽核保留
-- 內部函式（revoke all，任何角色都不能直接呼叫）
--   _offline_draft_entries_ok(內容)              格式檢查（與 offlineDraftRules.js 的 offlineDraftFormatError 相同）
--   _offline_draft_violations(聯盟, 人數, 內容, 模式)  規則 R1～R7、R9（與 offlineDraftRules.js 逐字相同，有對照測試）
--   _offline_draft_state_error(聯盟, draft_id, revision)  R0：選秀方式、草稿列、draft_id、revision、狀態、鎖定
-- 修改
--   unfinalize_league_teams：草稿列存在就拒絕（409 OFFLINE_DRAFT_STARTED），其餘與 20270178 相同。
--   trg_league_settings_draft_guard 與觸發器：草稿列存在時，選秀方式、順位方式、隊伍數、名單配置、兩個外籍上限不能改，
--     也不能設定線上選秀時間（2.5.3；觸發器函式是 volatile，每個查詢重新取快照，看得到剛提交的草稿列）。
--   transfer_league_manager：取鎖改成 league_transfer → league_join，鎖內檢查「登錄草稿進行中」與「選秀進行中」（2.5.3）；其餘與 20270127 逐字相同。
--   accept_league_transfer_request：上面兩種是暫時的狀態，移轉被這兩種原因擋下時請求維持「等待中」（原本任何失敗都會把請求標成失敗，
--     要管理員重送）；其餘與 20270155 逐字相同。
--
-- 取鎖順序（2.5.2）：league_transfer → league_join → draft_tick → league_settings 列（for update）→ league_offline_drafts 列（for update）。
--
-- 這支 migration 沒有改 draft_reorder：手動登錄聯盟只有在草稿期間才有籤表而且沒有人被選（開始登錄同時建兩者、放棄同時刪兩者，
--   送出後聯盟已不是 pre-draft），draft_reorder 原本的「pre-draft、沒有人被選走」檢查已經涵蓋「只有草稿期間能調整」。
--
-- 套用順序：網站程式在 P4 之前不會呼叫這些函式；先部署網站或先套用都安全。

do $$
begin
  if not exists (select 1 from public.schema_migrations where version = '20270179_offline_draft_tables') then
    raise exception '請先套用 20270179_offline_draft_tables.sql';
  end if;
  if not exists (select 1 from public.schema_migrations where version = '20270127_transfer_league_manager') then
    raise exception '請先套用 20270127_transfer_league_manager.sql';
  end if;
  if not exists (select 1 from public.schema_migrations where version = '20270155_league_transfer_requests') then
    raise exception '請先套用 20270155_league_transfer_requests.sql';
  end if;
end $$;

-- ── 內部：格式檢查 ──
create or replace function public._offline_draft_entries_ok(p_entries jsonb)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select jsonb_typeof(p_entries) = 'array'
     and jsonb_array_length(p_entries) <= 1000
     and not exists (
       select 1 from jsonb_array_elements(p_entries) x
       where jsonb_typeof(x) <> 'object'
          or jsonb_typeof(x -> 'managerId') is distinct from 'string'
          or (x ->> 'managerId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          or jsonb_typeof(x -> 'playerId') is distinct from 'string'
          or (x ->> 'playerId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          or jsonb_typeof(x -> 'slot') is distinct from 'number'
          or (x ->> 'slot')::numeric <> trunc((x ->> 'slot')::numeric)
          or abs((x ->> 'slot')::numeric) > 100000
     )
$$;

-- ── 內部：規則 R1～R7、R9（與 src/lib/shared/offlineDraftRules.js 逐字相同）──
create or replace function public._offline_draft_violations(p_league_id uuid, p_rounds int, p_entries jsonb, p_mode text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_active int;
  v_onteam int;
  v_out jsonb;
begin
  select foreigner_active_limit, foreigner_on_team_limit into v_active, v_onteam from league_settings where league_id = p_league_id;

  with e as (
    select t.ord, lower(t.x ->> 'managerId')::uuid as manager_id, (t.x ->> 'slot')::numeric::int as slot, lower(t.x ->> 'playerId')::uuid as player_id
    from jsonb_array_elements(p_entries) with ordinality as t(x, ord)
  ),
  mem as (select manager_id, nickname from league_members where league_id = p_league_id),
  pl as (select player_id, available, identity from player_list where player_id in (select player_id from e)),
  team as (
    select mem.manager_id, mem.nickname,
           count(e.ord) as cnt,
           count(e.ord) filter (where pl.identity = 'foreigner') as foreign_cnt
    from mem
    left join e on e.manager_id = mem.manager_id
    left join pl on pl.player_id = e.player_id
    group by mem.manager_id, mem.nickname
  ),
  v as (
    select 'R1' as code, e.manager_id, e.slot, e.player_id, '這位玩家不在聯盟中' as message
    from e where not exists (select 1 from mem where mem.manager_id = e.manager_id)
    union all
    select 'R2', e.manager_id, e.slot, e.player_id, '第 ' || e.slot || ' 位超出每隊人數（' || p_rounds || '）'
    from e where e.slot < 1 or e.slot > p_rounds
    union all
    select 'R2', e.manager_id, e.slot, e.player_id, '第 ' || e.slot || ' 位重複登錄'
    from e where exists (select 1 from e e2 where e2.manager_id = e.manager_id and e2.slot = e.slot and e2.ord < e.ord)
    union all
    select 'R3', e.manager_id, e.slot, e.player_id, '這位球員目前不可選'
    from e left join pl on pl.player_id = e.player_id where pl.available is not true
    union all
    select 'R4', e.manager_id, e.slot, e.player_id, '這位球員已登錄在 ' || coalesce(mem.nickname, '其他隊')
    from e
    join lateral (select e2.manager_id as first_manager from e e2 where e2.player_id = e.player_id and e2.ord < e.ord order by e2.ord limit 1) f on true
    left join mem on mem.manager_id = f.first_manager
    union all
    select 'R5', team.manager_id, null::int, null::uuid, team.nickname || ' 超過每隊人數上限（' || p_rounds || '）'
    from team where team.cnt > p_rounds
    union all
    select 'R6', team.manager_id, null::int, null::uuid, team.nickname || '：外籍球員已達上限（' || v_active || '），不能再選外籍球員'
    from team where v_active is not null and team.foreign_cnt > v_active
    union all
    select 'R7', team.manager_id, null::int, null::uuid, team.nickname || '：外籍球員超過名單上限（' || v_onteam || '）'
    from team where v_onteam is not null and team.foreign_cnt > v_onteam
    union all
    select 'R9', team.manager_id, null::int, null::uuid, team.nickname || ' 還差 ' || (p_rounds - team.cnt) || ' 位'
    from team where p_mode = 'submit' and team.cnt < p_rounds
  )
  select coalesce(jsonb_agg(
           jsonb_build_object('code', v.code, 'managerId', v.manager_id, 'slot', v.slot, 'playerId', v.player_id, 'message', v.message)
           order by v.code collate "C", v.manager_id::text collate "C", v.slot nulls first, v.player_id::text collate "C" nulls first, v.message collate "C"
         ), '[]'::jsonb)
    into v_out
  from v;
  return v_out;
end;
$$;

-- ── 內部：目前的草稿內容（排序固定，給回傳、稽核與驗證用）──
create or replace function public._offline_draft_entries_json(p_draft_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('managerId', manager_id, 'slot', slot, 'playerId', player_id) order by manager_id::text collate "C", slot), '[]'::jsonb)
  from league_offline_draft_entries where draft_id = p_draft_id
$$;

-- ── 內部：R0（呼叫端要先取 league_join → draft_tick、鎖住設定列與草稿列）──
create or replace function public._offline_draft_state_error(p_league_id uuid, p_draft_id uuid, p_revision int)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_type text;
  v_draft league_offline_drafts%rowtype;
  v_status text;
begin
  select draft_type into v_type from league_settings where league_id = p_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到這個聯盟', 'code', 'NO_LEAGUE');
  end if;
  if v_type is distinct from 'Manual Entry' then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這個聯盟不是手動登錄', 'code', 'NOT_MANUAL_ENTRY');
  end if;
  select * into v_draft from league_offline_drafts where league_id = p_league_id;
  if not found then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這份草稿已被放棄或重新開始，請重新載入', 'code', 'DRAFT_REPLACED', 'latest', null);
  end if;
  if v_draft.state = 'submitted' then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '登錄已送出，不能修改', 'code', 'ALREADY_SUBMITTED');
  end if;
  if v_draft.draft_id is distinct from p_draft_id then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這份草稿已被放棄或重新開始，請重新載入', 'code', 'DRAFT_REPLACED',
      'latest', jsonb_build_object('draftId', v_draft.draft_id, 'revision', v_draft.revision));
  end if;
  if v_draft.revision is distinct from p_revision then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '草稿已被更新，請重新載入', 'code', 'REVISION_CONFLICT',
      'latest', jsonb_build_object('draftId', v_draft.draft_id, 'revision', v_draft.revision, 'entries', public._offline_draft_entries_json(v_draft.draft_id)));
  end if;
  select status::text into v_status from league_statuses where league_id = p_league_id;
  if v_status is distinct from 'pre-draft' then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '聯盟不在選秀前', 'code', 'NOT_PRE_DRAFT');
  end if;
  if not exists (select 1 from league_finalized_status where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '隊伍尚未鎖定', 'code', 'NOT_FINALIZED');
  end if;
  return null;
end;
$$;

revoke all on function public._offline_draft_entries_ok(jsonb) from public, anon, authenticated, service_role;
revoke all on function public._offline_draft_violations(uuid, int, jsonb, text) from public, anon, authenticated, service_role;
revoke all on function public._offline_draft_entries_json(uuid) from public, anon, authenticated, service_role;
revoke all on function public._offline_draft_state_error(uuid, uuid, int) from public, anon, authenticated, service_role;

-- ── 開始登錄 ──
create or replace function public.offline_draft_start(p_league_id uuid, p_actor uuid, p_manager_order uuid[], p_pick_sequence uuid[] default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_set league_settings%rowtype;
  v_status text;
  v_rounds int;
  v_teams int := coalesce(array_length(p_manager_order, 1), 0);
  v_members uuid[];
  v_built jsonb;
  v_draft_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('league_join:' || p_league_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));
  -- 先鎖設定列，之後才讀設定（2.5.3：與設定的 UPDATE 序列化）
  select * into v_set from league_settings where league_id = p_league_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到這個聯盟', 'code', 'NO_LEAGUE');
  end if;
  if v_set.draft_type is distinct from 'Manual Entry' then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這個聯盟不是手動登錄', 'code', 'NOT_MANUAL_ENTRY');
  end if;
  select status::text into v_status from league_statuses where league_id = p_league_id;
  if v_status is distinct from 'pre-draft' then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '聯盟不在選秀前', 'code', 'NOT_PRE_DRAFT');
  end if;
  if not exists (select 1 from league_finalized_status where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '請先鎖定隊伍名單，才能開始登錄', 'code', 'NOT_FINALIZED');
  end if;
  if exists (select 1 from league_offline_drafts where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '已經開始登錄了，請重新整理', 'code', 'OFFLINE_DRAFT_EXISTS');
  end if;
  if exists (select 1 from draft_picks where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '已經有選秀順序，不能開始登錄', 'code', 'DRAFT_EXISTS');
  end if;
  if v_set.live_draft_time is not null then
    -- 手動登錄聯盟的線上選秀時間應該是空的；有值代表設定不一致（例如手動改過資料），避免被「選秀失敗重置」刪掉籤表
    return jsonb_build_object('ok', false, 'status', 409, 'error', '這個聯盟還有線上選秀時間，請先清除後再開始登錄', 'code', 'SETTINGS_INCONSISTENT');
  end if;

  -- 每隊人數：名單配置去掉 NA 格（舊資料叫 Minor），與網站 getActiveRosterLimit 相同
  select coalesce(sum(coalesce(substring(value from '^\s*(-?\d+)')::int, 0)), 0) into v_rounds
  from jsonb_each_text(v_set.roster_positions) where key not in ('NA', 'Minor');
  if v_rounds < 1 or v_rounds > 100 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '名單配置的人數不正確', 'code', 'BAD_ROUNDS');
  end if;

  -- 第 1 輪順序必須剛好是目前的成員（已鎖定，正常不會變）
  select array_agg(manager_id order by manager_id) into v_members from league_members where league_id = p_league_id;
  if v_teams = 0 or (select count(distinct x) from unnest(p_manager_order) x) <> v_teams
     or (select array_agg(x order by x) from unnest(p_manager_order) x) is distinct from v_members then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '成員剛剛有變更，請重新整理', 'code', 'MEMBERS_CHANGED');
  end if;
  -- 「順序」由網站算好整份序列；長度要與這裡算出的人數相符，其他順位方式不送序列（與 draft_init 相同）
  if (coalesce(v_set.draft_order_type, 'snake') = 'linear') <> (p_pick_sequence is not null)
     or (p_pick_sequence is not null and array_length(p_pick_sequence, 1) is distinct from v_teams * v_rounds) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '設定剛剛有變更，請重新整理', 'code', 'SETTINGS_CHANGED');
  end if;

  v_built := public._draft_build_picks(p_league_id, v_rounds, p_manager_order, p_pick_sequence);
  if not coalesce((v_built ->> 'ok')::boolean, false) then
    return v_built;
  end if;
  update league_settings set draft_order_decided_at = null where league_id = p_league_id;

  insert into league_offline_drafts (league_id, state, rounds, revision, started_by, started_at, updated_by, updated_at)
  values (p_league_id, 'draft', v_rounds, 1, p_actor, now(), p_actor, now())
  returning draft_id into v_draft_id;
  insert into league_offline_draft_audit (league_id, draft_id, actor_id, action, revision, changes)
  values (p_league_id, v_draft_id, p_actor, 'start', 1, jsonb_build_object('entries', '[]'::jsonb, 'managerOrder', to_jsonb(p_manager_order)));

  return jsonb_build_object('ok', true, 'draftId', v_draft_id, 'revision', 1, 'rounds', v_rounds, 'teams', v_teams);
end;
$$;

-- ── 儲存草稿 ──
create or replace function public.offline_draft_save(p_league_id uuid, p_actor uuid, p_draft_id uuid, p_revision int, p_entries jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_err jsonb;
  v_draft league_offline_drafts%rowtype;
  v_violations jsonb;
  v_changes jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('league_join:' || p_league_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));
  perform 1 from league_settings where league_id = p_league_id for update;
  select * into v_draft from league_offline_drafts where league_id = p_league_id for update;

  v_err := public._offline_draft_state_error(p_league_id, p_draft_id, p_revision);
  if v_err is not null then return v_err; end if;

  if p_entries is null or not public._offline_draft_entries_ok(p_entries) then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '草稿內容格式不正確', 'code', 'BAD_ENTRIES');
  end if;
  -- R8：有任何違規就整份拒絕，回傳全部違規
  v_violations := public._offline_draft_violations(p_league_id, v_draft.rounds, p_entries, 'draft');
  if jsonb_array_length(v_violations) > 0 then
    return jsonb_build_object('ok', false, 'status', 422, 'error', '草稿有 ' || jsonb_array_length(v_violations) || ' 個問題，沒有儲存', 'code', 'VIOLATIONS', 'violations', v_violations);
  end if;

  -- 稽核：相對上一版的增減（added／removed：球員新登錄或移除；moved：同一位球員換了隊或第幾位）
  with n as (
    select lower(x ->> 'managerId')::uuid as manager_id, (x ->> 'slot')::numeric::int as slot, lower(x ->> 'playerId')::uuid as player_id
    from jsonb_array_elements(p_entries) x
  ),
  o as (select manager_id, slot, player_id from league_offline_draft_entries where draft_id = p_draft_id)
  select jsonb_build_object(
    'added', coalesce((select jsonb_agg(jsonb_build_array(n.manager_id, n.slot, n.player_id) order by n.manager_id::text collate "C", n.slot) from n where not exists (select 1 from o where o.player_id = n.player_id)), '[]'::jsonb),
    'removed', coalesce((select jsonb_agg(jsonb_build_array(o.manager_id, o.slot, o.player_id) order by o.manager_id::text collate "C", o.slot) from o where not exists (select 1 from n where n.player_id = o.player_id)), '[]'::jsonb),
    'moved', coalesce((select jsonb_agg(jsonb_build_array(n.manager_id, n.slot, n.player_id) order by n.manager_id::text collate "C", n.slot) from n join o on o.player_id = n.player_id where o.manager_id <> n.manager_id or o.slot <> n.slot), '[]'::jsonb)
  ) into v_changes;

  delete from league_offline_draft_entries where draft_id = p_draft_id;
  insert into league_offline_draft_entries (draft_id, league_id, manager_id, slot, player_id)
  select p_draft_id, p_league_id, lower(x ->> 'managerId')::uuid, (x ->> 'slot')::numeric::int, lower(x ->> 'playerId')::uuid
  from jsonb_array_elements(p_entries) x;

  update league_offline_drafts set revision = revision + 1, updated_by = p_actor, updated_at = now()
  where draft_id = p_draft_id returning * into v_draft;
  insert into league_offline_draft_audit (league_id, draft_id, actor_id, action, revision, changes)
  values (p_league_id, p_draft_id, p_actor, 'save', v_draft.revision, v_changes);

  return jsonb_build_object('ok', true, 'draftId', p_draft_id, 'revision', v_draft.revision, 'savedAt', v_draft.updated_at);
end;
$$;

-- ── 送出 ──
create or replace function public.offline_draft_submit(p_league_id uuid, p_actor uuid, p_draft_id uuid, p_revision int)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_err jsonb;
  v_draft league_offline_drafts%rowtype;
  v_start_text text;
  v_start date;
  v_entries jsonb;
  v_violations jsonb;
  v_total int;
  v_rounds int[];
  v_picks int[];
  v_managers uuid[];
  v_players uuid[];
  v_n int;
begin
  perform pg_advisory_xact_lock(hashtextextended('league_join:' || p_league_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));
  select start_scoring_on into v_start_text from league_settings where league_id = p_league_id for update;
  select * into v_draft from league_offline_drafts where league_id = p_league_id for update;

  v_err := public._offline_draft_state_error(p_league_id, p_draft_id, p_revision);
  if v_err is not null then return v_err; end if;

  -- 硬停止（決定 5.2）：開始計分日前 1 天（台灣日期）起不能送出
  if v_start_text ~ '^\d{4}\.\d{1,2}\.\d{1,2}$' then
    v_start := to_date(v_start_text, 'YYYY.MM.DD');
  end if;
  if v_start is null then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '開始計分日無法判讀，請聯絡網站管理員', 'code', 'HARD_STOP');
  end if;
  if (now() at time zone 'Asia/Taipei')::date >= v_start - 1 then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '開始計分日前 1 天起不能再送出登錄，請聯絡網站管理員', 'code', 'HARD_STOP');
  end if;

  -- R9、R10：以資料庫裡的草稿為準重新驗證（球員是否仍可選、外籍規則、每隊剛好 rounds 人）
  v_entries := public._offline_draft_entries_json(p_draft_id);
  v_violations := public._offline_draft_violations(p_league_id, v_draft.rounds, v_entries, 'submit');
  if jsonb_array_length(v_violations) > 0 then
    return jsonb_build_object('ok', false, 'status', 422, 'error', '還有 ' || jsonb_array_length(v_violations) || ' 個問題，不能送出', 'code', 'VIOLATIONS', 'violations', v_violations);
  end if;

  -- 寫入 draft_picks：每隊依 slot 排序的第 k 位球員，寫到該隊在籤表中第 k 個 pick_number。
  -- 先刪空籤表再一次 insert（INSERT 不會觸發 notify_draft_pick，不會發出「輪到你選秀」通知；2.7）。
  select count(*) into v_total from draft_picks where league_id = p_league_id;
  with p as (
    select round_number, pick_number, manager_id, row_number() over (partition by manager_id order by pick_number) as k
    from draft_picks where league_id = p_league_id and player_id is null
  ),
  en as (
    select manager_id, player_id, row_number() over (partition by manager_id order by slot) as k
    from league_offline_draft_entries where draft_id = p_draft_id
  )
  select array_agg(p.round_number order by p.pick_number), array_agg(p.pick_number order by p.pick_number),
         array_agg(p.manager_id order by p.pick_number), array_agg(en.player_id order by p.pick_number)
    into v_rounds, v_picks, v_managers, v_players
  from p join en on en.manager_id = p.manager_id and en.k = p.k;
  if coalesce(array_length(v_picks, 1), 0) <> v_total or v_total <> v_draft.rounds * (select count(*) from league_members where league_id = p_league_id) then
    raise exception 'offline_draft_submit：籤表與草稿對不上（聯盟 %，籤表 % 筆、可寫入 % 筆）', p_league_id, v_total, coalesce(array_length(v_picks, 1), 0);
  end if;

  delete from draft_picks where league_id = p_league_id;
  insert into draft_picks (league_id, round_number, pick_number, manager_id, player_id, picked_at, is_auto_picked, deadline)
  select p_league_id, r, pn, m, pid, now(), false, null
  from unnest(v_rounds, v_picks, v_managers, v_players) as u(r, pn, m, pid);
  get diagnostics v_n = row_count;
  if v_n <> v_total then
    raise exception 'offline_draft_submit：寫入 draft_picks 的筆數不對（聯盟 %，應為 %、實際 %）', p_league_id, v_total, v_n;
  end if;

  update league_offline_drafts set state = 'submitted', submitted_by = p_actor, submitted_at = now(), updated_by = p_actor, updated_at = now()
  where draft_id = p_draft_id;
  insert into league_offline_draft_audit (league_id, draft_id, actor_id, action, revision, changes)
  values (p_league_id, p_draft_id, p_actor, 'submit', v_draft.revision, jsonb_build_object('entries', v_entries));

  -- 同一個交易完成選秀（決定 5.1 的 B2）：失敗就整個回滾，草稿保留
  perform public.finish_draft_for_league(p_league_id);

  return jsonb_build_object('ok', true, 'draftId', p_draft_id, 'revision', v_draft.revision, 'picks', v_total);
end;
$$;

-- ── 放棄草稿 ──
create or replace function public.offline_draft_discard(p_league_id uuid, p_actor uuid, p_draft_id uuid, p_revision int)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_err jsonb;
  v_entries jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended('league_join:' || p_league_id::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('draft_tick:' || p_league_id::text, 0));
  perform 1 from league_settings where league_id = p_league_id for update;
  perform 1 from league_offline_drafts where league_id = p_league_id for update;

  v_err := public._offline_draft_state_error(p_league_id, p_draft_id, p_revision);
  if v_err is not null then return v_err; end if;

  v_entries := public._offline_draft_entries_json(p_draft_id);
  delete from league_offline_drafts where draft_id = p_draft_id; -- 內容 on delete cascade 一起刪
  delete from draft_picks where league_id = p_league_id;         -- 空籤表
  update league_settings set draft_order_decided_at = null where league_id = p_league_id;
  insert into league_offline_draft_audit (league_id, draft_id, actor_id, action, revision, changes)
  values (p_league_id, p_draft_id, p_actor, 'discard', p_revision, jsonb_build_object('entries', v_entries));

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.offline_draft_start(uuid, uuid, uuid[], uuid[]) from public, anon, authenticated;
revoke all on function public.offline_draft_save(uuid, uuid, uuid, int, jsonb) from public, anon, authenticated;
revoke all on function public.offline_draft_submit(uuid, uuid, uuid, int) from public, anon, authenticated;
revoke all on function public.offline_draft_discard(uuid, uuid, uuid, int) from public, anon, authenticated;
grant execute on function public.offline_draft_start(uuid, uuid, uuid[], uuid[]) to service_role;
grant execute on function public.offline_draft_save(uuid, uuid, uuid, int, jsonb) to service_role;
grant execute on function public.offline_draft_submit(uuid, uuid, uuid, int) to service_role;
grant execute on function public.offline_draft_discard(uuid, uuid, uuid, int) to service_role;

-- ── 解除鎖定：草稿列存在就拒絕（其餘與 20270178 相同）──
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
  -- 手動登錄已開始（#503 P3，20270180）：要先放棄草稿
  if exists (select 1 from league_offline_drafts where league_id = p_league_id) then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '已經開始登錄，請先放棄草稿再解除鎖定', 'code', 'OFFLINE_DRAFT_STARTED');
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

-- ── 設定觸發器：草稿列存在時鎖定設定（2.5.3）──
-- 觸發器函式不可宣告成 stable／immutable：每個查詢要重新取快照，才看得到剛提交的草稿列。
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
  if (new.draft_type is distinct from old.draft_type
      or new.draft_order_type is distinct from old.draft_order_type
      or new.max_teams is distinct from old.max_teams
      or new.roster_positions is distinct from old.roster_positions
      or new.foreigner_on_team_limit is distinct from old.foreigner_on_team_limit
      or new.foreigner_active_limit is distinct from old.foreigner_active_limit
      or (new.live_draft_time is not null and new.live_draft_time is distinct from old.live_draft_time))
     and exists (select 1 from league_offline_drafts where league_id = new.league_id) then
    raise exception 'OFFLINE_DRAFT_LOCKED: 手動登錄已經開始，選秀方式、順位方式、隊伍數、名單配置與外籍上限不能修改（請先放棄草稿）' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

revoke all on function public.trg_league_settings_draft_guard() from public, anon, authenticated;

drop trigger if exists league_settings_draft_guard_trg on public.league_settings;
create trigger league_settings_draft_guard_trg
  before update of draft_type, draft_order_type, max_teams, roster_positions, foreigner_on_team_limit, foreigner_active_limit, live_draft_time
  on public.league_settings
  for each row execute function public.trg_league_settings_draft_guard();

-- ── 隊伍移轉：league_transfer → league_join，鎖內檢查（2.5.3；其餘與 20270127 逐字相同）──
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
  -- 取鎖順序 league_transfer → league_join（#503 P3，20270180）：與開始登錄、鎖定、加入、退出序列化，鎖內檢查
  perform pg_advisory_xact_lock(hashtextextended('league_join:' || p_league_id::text, 0));
  if exists (select 1 from league_offline_drafts where league_id = p_league_id and state = 'draft') then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '登錄選秀進行中，請先送出或放棄草稿', 'code', 'OFFLINE_DRAFT_STARTED');
  end if;
  if exists (select 1 from league_statuses where league_id = p_league_id and status = 'drafting now') then
    return jsonb_build_object('ok', false, 'status', 409, 'error', '選秀進行中不能移轉隊伍，請等選秀結束後再操作', 'code', 'DRAFTING_NOW');
  end if;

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

-- ── 接受移轉請求：移轉因「暫時的狀態」被擋（登錄草稿進行中、選秀進行中）時，請求維持等待中，不標成失敗（其餘與 20270155 逐字相同）──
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

  -- 暫時的狀態（登錄草稿進行中、選秀進行中）：請求維持等待中，狀態結束後可以再接受（#503 P3，20270180）
  if (v_res ->> 'code') in ('OFFLINE_DRAFT_STARTED', 'DRAFTING_NOW') then
    return v_res || jsonb_build_object('request_status', 'pending');
  end if;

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

notify pgrst, 'reload schema';

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270180_offline_draft_functions') on conflict do nothing;
