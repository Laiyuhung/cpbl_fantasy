-- #113：選秀「初始化」與「手動選人」改成資料庫裡的單一交易。
--
-- 舊做法：
--   · draft/init：先刪除所有順位（錯誤被忽略）再新增，新增失敗聯盟就沒有任何順位；也沒有鎖，兩個同時初始化可能各產生一份。
--   · draft/pick：選人與「設定下一位的時限」是兩個獨立更新，後者的錯誤被忽略。
-- 新做法：
--   · draft_init(聯盟, 輪數, 經理人順序)：與自動選秀（draft_tick_league）使用同一把鎖（'draft_tick:' || 聯盟），
--     在同一個交易裡檢查「還沒產生過」、產生蛇形順位、設定狀態與第 1 順位時限。
--   · draft_make_pick(聯盟, 經理人, 球員)：同一把鎖下檢查輪次／球員是否被選走／外籍上限，寫入選人並設定下一位時限。
-- 規則的來源不變（外籍上限、每順位用時 draft_pick_duration_seconds 與 JS 一致）。
--
-- 只新增函式；可重複執行。route 之後再改用 .rpc，在那之前行為完全不變。
-- 回傳 jsonb：{ ok: true, ... } 或 { ok: false, error: '中文訊息', status: 400|403|409, code? }

-- 產生蛇形選秀順位。p_manager_order 是（已經洗牌的）經理人順序，p_total_rounds 是輪數
create or replace function public.draft_init(p_league_id uuid, p_total_rounds int, p_manager_order uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_teams int := coalesce(array_length(p_manager_order, 1), 0);
  v_start timestamptz;
  v_picktime text;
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

  insert into draft_picks (league_id, round_number, pick_number, manager_id, is_auto_picked)
  select p_league_id, r, (r - 1) * v_teams + i + 1,
         p_manager_order[case when r % 2 = 0 then v_teams - i else i + 1 end],
         false
  from generate_series(1, p_total_rounds) r, generate_series(0, v_teams - 1) i;

  update league_statuses set status = 'pre-draft' where league_id = p_league_id;

  -- 第 1 順位時限 = 選秀開始時間 + 每順位時間（與 draft_tick_league 的規則相同）
  if v_start is not null and v_picktime is not null then
    update draft_picks set deadline = v_start + make_interval(secs => public.draft_pick_duration_seconds(v_picktime))
    where league_id = p_league_id and pick_number = 1;
  end if;

  return jsonb_build_object('ok', true, 'teams', v_teams, 'rounds', p_total_rounds, 'total_picks', v_teams * p_total_rounds);
end;
$$;

-- 手動選人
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

revoke all on function public.draft_init(uuid, int, uuid[]) from public, anon, authenticated;
revoke all on function public.draft_make_pick(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.draft_init(uuid, int, uuid[]) to service_role;
grant execute on function public.draft_make_pick(uuid, uuid, uuid) to service_role;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270126_draft_functions') on conflict do nothing;
