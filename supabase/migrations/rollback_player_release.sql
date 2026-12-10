-- 還原 20270102_player_release.sql：移除 release_player，player_team_on／apply_due_player_transfers／cancel_player_transfer 還原成 20261128 版。
-- 注意：已經設為自由球員（歷史最後一段有 end_date）的球員不會自動恢復；請先在後台「撤銷」或用轉隊簽回球隊再還原。

drop function if exists public.release_player(uuid, date, text);

create or replace function public.player_team_on(p_player_id uuid, p_date date)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(
    (select h.team from public.player_team_history h
      where h.player_id = p_player_id and h.start_date <= p_date and (h.end_date is null or h.end_date >= p_date)
      order by h.start_date desc limit 1),
    (select p.team from public.player_list p where p.player_id = p_player_id)
  );
$$;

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

notify pgrst, 'reload schema';
