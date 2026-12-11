-- 選秀通知：輪到你選秀、再 3 順位輪到你。
--   · 新的通知種類 'draft'（通知設定多一個「選秀」開關，預設開）。
--   · 觸發點：有人選走一個球員（draft_picks.player_id 從空變有值，含自動選人）、或選秀剛開始（league_statuses 變成 'drafting now'）。
--   · 每次觸發會找「目前輪到的順位」通知那位經理；再往後數第 3 順位（還要等 3 手）的經理收到預告。
--   · 同一順位同一種通知只發一次（dedupe_key）；通知一樣經過 notify_one（總開關、個別開關、靜音聯盟都會生效）。
-- 可重複執行。還原：rollback_draft_notify.sql

alter table public.notification_prefs add column if not exists draft boolean not null default true;

alter table public.notifications drop constraint if exists notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in ('trade', 'waiver', 'move', 'league', 'draft', 'system'));

create or replace function public.notify_pref_allows(p_manager uuid, p_league uuid, p_kind text)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce((
    select case p_kind when 'trade' then p.trade when 'waiver' then p.waiver when 'move' then p.move when 'league' then p.league when 'draft' then p.draft else true end
           and not (p_league is not null and p_league = any(p.muted_league_ids))
    from public.notification_prefs p where p.manager_id = p_manager
  ), true);
$$;

create or replace function public.draft_notify_progress(p_league uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cur    public.draft_picks%rowtype;
  v_soon   public.draft_picks%rowtype;
  v_lg     text;
  v_pt     text;
  v_dur    integer;
  v_limit  text;
begin
  select * into v_cur from public.draft_picks
   where league_id = p_league and player_id is null
   order by pick_number asc limit 1;
  if not found then return; end if;

  v_lg := public.notify_league_name(p_league);
  select live_draft_pick_time into v_pt from public.league_settings where league_id = p_league;
  begin
    v_dur := public.draft_pick_duration_seconds(v_pt);
  exception when others then v_dur := null;
  end;
  v_limit := case when v_dur is null then '' when v_dur >= 60 then '，每手 ' || (v_dur / 60)::text || ' 分鐘' else '，每手 ' || v_dur::text || ' 秒' end;

  perform public.notify_one(v_cur.manager_id, p_league, 'draft', v_lg || '：輪到你選秀了',
    '第 ' || v_cur.round_number::text || ' 輪（總第 ' || v_cur.pick_number::text || ' 順位）' || v_limit || '，時間到會自動幫你選',
    '/league/' || p_league::text || '/draft', 'draft-turn:' || v_cur.pick_id::text);

  -- 往後數第 3 手（中間還有 2 位，加上現在這位，共 3 手之後輪到）
  select * into v_soon from public.draft_picks
   where league_id = p_league and player_id is null
   order by pick_number asc offset 3 limit 1;
  if found and v_soon.manager_id is distinct from v_cur.manager_id then
    perform public.notify_one(v_soon.manager_id, p_league, 'draft', v_lg || '：再 3 手就輪到你選秀',
      '你是第 ' || v_soon.round_number::text || ' 輪（總第 ' || v_soon.pick_number::text || ' 順位），現在輪到第 ' || v_cur.pick_number::text || ' 順位，可以先準備',
      '/league/' || p_league::text || '/draft', 'draft-soon:' || v_soon.pick_id::text);
  end if;
end $$;

create or replace function public.trg_draft_notify_pick()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.draft_notify_progress(new.league_id);
  return null;
end $$;

drop trigger if exists notify_draft_pick on public.draft_picks;
create trigger notify_draft_pick after update of player_id on public.draft_picks
  for each row when (old.player_id is null and new.player_id is not null)
  execute function public.trg_draft_notify_pick();

create or replace function public.trg_draft_notify_start()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.draft_notify_progress(new.league_id);
  return null;
end $$;

drop trigger if exists notify_draft_start on public.league_statuses;
create trigger notify_draft_start after update of status on public.league_statuses
  for each row when (new.status = 'drafting now' and old.status is distinct from new.status)
  execute function public.trg_draft_notify_start();

revoke all on function public.draft_notify_progress(uuid), public.trg_draft_notify_pick(), public.trg_draft_notify_start() from public, anon, authenticated;
