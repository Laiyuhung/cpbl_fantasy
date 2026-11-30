-- 球員轉隊：可以指定「生效日」（過去、今天、未來都可以），整個系統從生效日起依新球隊顯示。
--   · player_team_history 是唯一的真相：每段期間一列（end_date 空白 = 目前這段，含起訖日）。
--   · player_list.team 永遠是「台灣時間今天」的球隊：
--       生效日 ≤ 今天 → 立刻換；生效日在未來 → player_list.team 先不動，
--       到了生效日由排程（每天台灣 00:05）或 apply_due_player_transfers() 換過去。
--   · 其他資料（每日數據、陣容、賽程、未上場…）要看「某一天」的球隊時，用 player_team_on(player_id, date)。
-- 內容：
--   1. record_player_transfer：允許未來的生效日（未來的不動 player_list.team）。
--   2. apply_due_player_transfers：把「已到生效日」的轉隊反映到 player_list.team，回傳換了幾位。
--   3. cancel_player_transfer：撤銷這位球員「最近一次」轉隊（還沒生效的、或打錯的）。
--   3b. set_player_initial_team：更正「初始球隊」（一開始登錄錯球隊，不是轉隊，不留轉隊紀錄）。
--   4. trg_player_team_history：球員有尚未生效的轉隊時，不能直接改 player_list.team（要先撤銷）。
--      後台（API）已經不允許直接改球隊：要嘛「更改初始球隊」、要嘛「轉隊」。
--   5. 排程：每天台灣 00:05 執行 apply_due_player_transfers()（需要 pg_cron；沒有的話略過，API 也會自己補）。
-- 可重複執行。

-- ── 1. 補登／預約轉隊 ─────────────────────────────────────────────
create or replace function public.record_player_transfer(p_player_id uuid, p_new_team text, p_effective date, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_open  public.player_team_history%rowtype;
begin
  if p_new_team is null or btrim(p_new_team) = '' or p_effective is null then
    raise exception '新球隊與生效日都必須提供';
  end if;
  if not exists (select 1 from public.player_list where player_id = p_player_id) then
    raise exception 'player not found' using errcode = 'P0002';
  end if;

  perform set_config('app.transfer_apply', '1', true);

  select * into v_open from public.player_team_history where player_id = p_player_id and end_date is null for update;
  if found then
    if v_open.team = p_new_team then
      raise exception '這位球員%已經是 %', case when v_open.start_date > v_today then '（預計 ' || v_open.start_date || ' 起）' else '' end, p_new_team;
    end if;
    if p_effective <= v_open.start_date then
      raise exception '生效日 % 必須晚於目前這段紀錄的起始日 %（要改更早的日期，請先撤銷最近一次轉隊）', p_effective, v_open.start_date;
    end if;
    update public.player_team_history set end_date = p_effective - 1 where id = v_open.id;
  end if;

  insert into public.player_team_history (player_id, team, start_date, note)
  values (p_player_id, p_new_team, p_effective, coalesce(nullif(btrim(p_note), ''), '轉隊'));

  -- 已經生效（今天或更早）才動 player_list.team；未來的等排程／apply_due_player_transfers
  if p_effective <= v_today then
    update public.player_list set team = p_new_team where player_id = p_player_id and team is distinct from p_new_team;
  end if;
  perform set_config('app.transfer_apply', '0', true);
end;
$$;

-- ── 2. 把已到生效日的轉隊反映到 player_list.team ──────────────────────
create or replace function public.apply_due_player_transfers()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_n integer;
begin
  perform set_config('app.transfer_apply', '1', true);
  with cur as (
    select distinct on (h.player_id) h.player_id, h.team
    from public.player_team_history h
    where h.start_date <= v_today and (h.end_date is null or h.end_date >= v_today)
    order by h.player_id, h.start_date desc
  )
  update public.player_list p set team = cur.team
  from cur
  where p.player_id = cur.player_id and p.team is distinct from cur.team;
  get diagnostics v_n = row_count;
  perform set_config('app.transfer_apply', '0', true);
  return v_n;
end;
$$;

-- ── 3. 撤銷最近一次轉隊 ─────────────────────────────────────────────
-- 回傳撤銷後這位球員（今天）的球隊。沒有更早的紀錄（沒轉過隊）就不能撤銷。
create or replace function public.cancel_player_transfer(p_player_id uuid)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_open  public.player_team_history%rowtype;
  v_prev  public.player_team_history%rowtype;
  v_team  text;
begin
  perform set_config('app.transfer_apply', '1', true);

  select * into v_open from public.player_team_history where player_id = p_player_id and end_date is null for update;
  if not found then raise exception '這位球員沒有轉隊紀錄'; end if;
  select * into v_prev from public.player_team_history
    where player_id = p_player_id and id <> v_open.id
    order by start_date desc limit 1 for update;
  if not found then raise exception '這位球員還沒有轉過隊，沒有可以撤銷的紀錄'; end if;

  delete from public.player_team_history where id = v_open.id;
  update public.player_team_history set end_date = null where id = v_prev.id;

  v_team := public.player_team_on(p_player_id, v_today);
  update public.player_list set team = v_team where player_id = p_player_id and team is distinct from v_team;
  perform set_config('app.transfer_apply', '0', true);
  return v_team;
end;
$$;

-- ── 3b. 更正「初始球隊」（一開始登錄錯球隊；不是轉隊） ───────────────────────
-- 只改最早那一段的球隊，不會留下轉隊紀錄。這位球員目前的球隊如果就是那一段（沒轉過隊），player_list.team 一起改。
create or replace function public.set_player_initial_team(p_player_id uuid, p_team text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_first public.player_team_history%rowtype;
  v_next  public.player_team_history%rowtype;
  v_team  text;
begin
  if p_team is null or btrim(p_team) = '' then raise exception '請選擇球隊'; end if;
  if not exists (select 1 from public.player_list where player_id = p_player_id) then
    raise exception 'player not found' using errcode = 'P0002';
  end if;
  perform set_config('app.transfer_apply', '1', true);

  select * into v_first from public.player_team_history where player_id = p_player_id order by start_date asc limit 1 for update;
  if not found then raise exception '這位球員沒有球隊紀錄'; end if;
  select * into v_next from public.player_team_history where player_id = p_player_id and id <> v_first.id order by start_date asc limit 1;
  if found and v_next.team = p_team then
    raise exception '初始球隊不能和下一段（% 起的 %）相同；要改請先撤銷那次轉隊', v_next.start_date, v_next.team;
  end if;

  update public.player_team_history set team = p_team where id = v_first.id;
  v_team := public.player_team_on(p_player_id, v_today);
  update public.player_list set team = v_team where player_id = p_player_id and team is distinct from v_team;
  perform set_config('app.transfer_apply', '0', true);
  return v_team;
end;
$$;

-- ── 4. 直接改 player_list.team 的觸發器：有尚未生效的轉隊時擋下 ─────────
create or replace function public.trg_player_team_history()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_open  public.player_team_history%rowtype;
begin
  if tg_op = 'INSERT' then
    if new.team is not null then
      insert into public.player_team_history (player_id, team, start_date, note)
      values (new.player_id, new.team, date '2000-01-01', '新增球員')
      on conflict do nothing;
    end if;
    return new;
  end if;

  if new.team is not distinct from old.team then return new; end if;
  -- 轉隊相關函式自己已經處理好紀錄（它們會設定這個旗標）
  if current_setting('app.transfer_apply', true) = '1' then return new; end if;

  select * into v_open from public.player_team_history where player_id = new.player_id and end_date is null for update;
  if found then
    if v_open.team = new.team then return new; end if;
    if v_open.start_date > v_today then
      raise exception '這位球員有尚未生效的轉隊（% 起轉到 %），請先撤銷後再修改球隊', v_open.start_date, v_open.team;
    end if;
    if v_open.start_date >= v_today then
      -- 今天才剛開的紀錄又被改（多半是改錯球隊）：直接更正，不留空檔
      update public.player_team_history set team = new.team, note = '轉隊（同日更正）' where id = v_open.id;
      return new;
    end if;
    update public.player_team_history set end_date = v_today - 1 where id = v_open.id;
  end if;
  if new.team is not null then
    insert into public.player_team_history (player_id, team, start_date, note) values (new.player_id, new.team, v_today, '轉隊');
  end if;
  return new;
end;
$$;

revoke all on function public.record_player_transfer(uuid, text, date, text) from public, anon, authenticated;
grant execute on function public.record_player_transfer(uuid, text, date, text) to service_role;
revoke all on function public.apply_due_player_transfers() from public, anon, authenticated;
grant execute on function public.apply_due_player_transfers() to service_role;
revoke all on function public.cancel_player_transfer(uuid) from public, anon, authenticated;
grant execute on function public.cancel_player_transfer(uuid) to service_role;
revoke all on function public.set_player_initial_team(uuid, text) from public, anon, authenticated;
grant execute on function public.set_player_initial_team(uuid, text) to service_role;

-- ── 5. 排程：每天台灣 00:05（UTC 16:05）把到期的轉隊換過去 ──────────────
do $$
begin
  perform cron.unschedule('apply-player-transfers');
exception when others then null;
end $$;
do $$
begin
  perform cron.schedule('apply-player-transfers', '5 16 * * *', 'select public.apply_due_player_transfers()');
exception when others then
  raise notice '沒有 pg_cron，略過排程（API 讀取球隊前會自己呼叫 apply_due_player_transfers）：%', sqlerrm;
end $$;

notify pgrst, 'reload schema';
