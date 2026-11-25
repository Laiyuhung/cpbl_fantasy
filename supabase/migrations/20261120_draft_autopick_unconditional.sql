-- 自動選秀改為「無條件」：選秀時間一到，輪到的人時限到了就由資料庫自動選，
-- 不再要求「有人進過選秀室」。取代 20261118 裡的 draft_tick_league / draft_tick_all。
-- （p_engage 參數保留以相容現有程式，但不再有作用。）
-- 注意：fn_reset_failed_drafts 只重置「30 分鐘內一球都沒選」的聯盟；
-- 自動選秀無條件後，沒人在線的聯盟會被自動選完，不會再被重置。
-- 可重複執行。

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

create or replace function public.draft_tick_all()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_count integer := 0;
  v_res text;
begin
  for r in
    select ls.league_id
    from public.league_statuses ls
    join public.league_settings s on s.league_id = ls.league_id
    where ls.status in ('pre-draft', 'drafting now')
      and s.live_draft_time <= now()
      and exists (select 1 from public.draft_picks dp where dp.league_id = ls.league_id and dp.player_id is null)
  loop
    begin
      v_res := public.draft_tick_league(r.league_id, false);
      if v_res in ('auto_picked', 'deadline_set') then v_count := v_count + 1; end if;
    exception when others then
      raise warning 'draft_tick failed for league %: %', r.league_id, sqlerrm;
    end;
  end loop;
  return v_count;
end;
$$;

revoke all on function public.draft_tick_league(uuid, boolean), public.draft_tick_all() from public, anon, authenticated;
grant execute on function public.draft_tick_league(uuid, boolean), public.draft_tick_all() to service_role;
