-- 球員「設為自由球員」（沒有下家）：可指定生效日（過去、今天、未來都可以）。
--   · 做法：把目前這段 player_team_history 的 end_date 設為「生效日前一天」，之後沒有新的一段 = 自由球員。
--   · 生效日 ≤ 今天 → player_list.team 立刻設為 NULL；生效日在未來 → 到了那天由排程／apply_due_player_transfers() 設為 NULL。
--   · 之後再用「轉隊」（record_player_transfer）簽進新球隊即可（沒有未結束的那一段時會直接新增一段）。
--   · cancel_player_transfer 加強：最近一次是「釋出」（沒有未結束的那一段）時，撤銷＝恢復原球隊。
-- 內容：0. player_team_on（自由球員期間回傳空）  1. release_player  2. apply_due_player_transfers（多處理「已釋出」）  3. cancel_player_transfer（可撤銷釋出）
-- 可重複執行；還原請執行 rollback_player_release.sql。

-- ── 0. player_team_on：自由球員期間回傳空（原本找不到那天的紀錄會退回 player_list.team，會讓「生效日之後、排程跑之前」的日期還看到原球隊）
--      規則：那天（含）以前最近的一段已結束且結束日早於那天 → 沒有球隊；完全沒有更早的紀錄才退回 player_list.team。
create or replace function public.player_team_on(p_player_id uuid, p_date date)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  with h as (
    select team, end_date from public.player_team_history
    where player_id = p_player_id and start_date <= p_date
    order by start_date desc limit 1
  )
  select case
    when exists (select 1 from h where end_date is null or end_date >= p_date) then (select team from h)
    when exists (select 1 from h) then null
    else (select p.team from public.player_list p where p.player_id = p_player_id)
  end;
$$;

-- ── 1. 釋出 ────────────────────────────────────────────────────────
create or replace function public.release_player(p_player_id uuid, p_effective date, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_open  public.player_team_history%rowtype;
begin
  if p_effective is null then raise exception '請選擇生效日'; end if;
  if not exists (select 1 from public.player_list where player_id = p_player_id) then
    raise exception 'player not found' using errcode = 'P0002';
  end if;
  perform set_config('app.transfer_apply', '1', true);

  select * into v_open from public.player_team_history where player_id = p_player_id and end_date is null for update;
  if not found then raise exception '這位球員目前已經是自由球員（沒有球隊）'; end if;
  if p_effective <= v_open.start_date then
    raise exception '生效日 % 必須晚於目前這段紀錄的起始日 %（要改更早的日期，請先撤銷最近一次轉隊）', p_effective, v_open.start_date;
  end if;
  update public.player_team_history
     set end_date = p_effective - 1,
         note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), note)
   where id = v_open.id;

  -- 已經生效（今天或更早；生效日當天起算自由球員）才清掉 player_list.team，未來的等排程
  if p_effective <= v_today then
    update public.player_list set team = null where player_id = p_player_id and team is not null;
  end if;
  perform set_config('app.transfer_apply', '0', true);
end;
$$;

-- ── 2. 把已到生效日的轉隊／釋出反映到 player_list.team ───────────────────
create or replace function public.apply_due_player_transfers()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_n integer;
  v_m integer;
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

  -- 已釋出：有紀錄，但今天沒有任何一段涵蓋，而且最後一段已經結束 → 沒有球隊
  update public.player_list p set team = null
  where p.team is not null
    and exists (select 1 from public.player_team_history h where h.player_id = p.player_id)
    and not exists (select 1 from public.player_team_history h
                     where h.player_id = p.player_id and h.start_date <= v_today and (h.end_date is null or h.end_date >= v_today))
    and not exists (select 1 from public.player_team_history h where h.player_id = p.player_id and (h.end_date is null or h.start_date > v_today));
  get diagnostics v_m = row_count;
  perform set_config('app.transfer_apply', '0', true);
  return v_n + v_m;
end;
$$;

-- ── 3. 撤銷最近一次轉隊／釋出 ────────────────────────────────────────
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
  if not found then
    -- 沒有未結束的一段：最近一次是「釋出」→ 撤銷＝恢復最後那一段
    select * into v_prev from public.player_team_history where player_id = p_player_id order by start_date desc limit 1 for update;
    if not found then raise exception '這位球員沒有轉隊紀錄'; end if;
    update public.player_team_history set end_date = null where id = v_prev.id;
    v_team := public.player_team_on(p_player_id, v_today);
    update public.player_list set team = v_team where player_id = p_player_id and team is distinct from v_team;
    perform set_config('app.transfer_apply', '0', true);
    return v_team;
  end if;
  select * into v_prev from public.player_team_history
    where player_id = p_player_id and id <> v_open.id
    order by start_date desc limit 1 for update;
  if not found then raise exception '這位球員還沒有轉過隊，沒有可以撤銷的紀錄'; end if;

  delete from public.player_team_history where id = v_open.id;
  if v_prev.end_date is not null and v_prev.end_date < v_open.start_date - 1 then
    -- 前一段結束後有空檔 = 那段之後被釋出：撤銷簽約＝回到自由球員（前一段維持結束）
    v_team := case when v_prev.end_date >= v_today then public.player_team_on(p_player_id, v_today) else null end;
  else
    update public.player_team_history set end_date = null where id = v_prev.id;
    v_team := public.player_team_on(p_player_id, v_today);
  end if;
  update public.player_list set team = v_team where player_id = p_player_id and team is distinct from v_team;
  perform set_config('app.transfer_apply', '0', true);
  return v_team;
end;
$$;

revoke all on function public.release_player(uuid, date, text) from public, anon, authenticated;
grant execute on function public.release_player(uuid, date, text) to service_role;

notify pgrst, 'reload schema';
