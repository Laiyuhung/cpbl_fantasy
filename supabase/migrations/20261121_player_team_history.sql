-- 球員球隊歷史（轉隊紀錄）。
-- 用途：單日數據判斷「未上場」時，要知道球員「那一天」屬於哪支球隊。
--   球隊已經登錄那天的比賽數據、但球員沒有數據 → 顯示「未上場」。
--   球員轉隊後，player_list.team 只有「現在」的球隊，所以另外記錄每段期間的球隊。
-- 內容：
--   1. player_team_history：每位球員每段期間一列（end_date 空白 = 目前仍在這隊，含起訖日）。
--   2. 目前所有球員各補一列（start_date = 2000-01-01，代表一直在這隊）。
--   3. player_list.team 一旦被修改，觸發器自動關閉舊紀錄、開新紀錄（以台灣時間今天為生效日）。
--   4. record_player_transfer()：補登「過去日期」的轉隊（觸發器只會用今天當生效日）。
--   5. 只有 service role 能讀寫（與其他資料表一樣，API 是唯一入口）。
-- 可重複執行。

create table if not exists public.player_team_history (
  id          bigint generated always as identity primary key,
  player_id   uuid not null references public.player_list(player_id) on delete cascade,
  team        text not null,
  start_date  date not null,
  end_date    date,
  note        text,
  created_at  timestamptz not null default now(),
  constraint player_team_history_range check (end_date is null or end_date >= start_date)
);

create index if not exists player_team_history_player_idx on public.player_team_history (player_id, start_date);
-- 同一位球員同時最多一筆「仍在這隊」的紀錄
create unique index if not exists player_team_history_one_open on public.player_team_history (player_id) where end_date is null;

alter table public.player_team_history enable row level security;
revoke all on public.player_team_history from anon, authenticated;
grant all on public.player_team_history to service_role;

-- 目前所有球員各補一列（已經有紀錄的不重複補）
insert into public.player_team_history (player_id, team, start_date, note)
select p.player_id, p.team, date '2000-01-01', '初始（目前球隊）'
from public.player_list p
where p.team is not null
  and not exists (select 1 from public.player_team_history h where h.player_id = p.player_id);

-- 把「某天」的球隊算出來；沒有紀錄時退回 player_list.team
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

-- 補登轉隊（可指定過去的生效日）。生效日當天起算新球隊，舊球隊算到前一天。
create or replace function public.record_player_transfer(p_player_id uuid, p_new_team text, p_effective date, p_note text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_open public.player_team_history%rowtype;
begin
  if p_new_team is null or p_effective is null then
    raise exception '新球隊與生效日都必須提供';
  end if;

  select * into v_open from public.player_team_history where player_id = p_player_id and end_date is null for update;
  if found then
    if v_open.team = p_new_team then return; end if;
    if p_effective <= v_open.start_date then
      raise exception '生效日 % 不能早於或等於目前這段紀錄的起始日 %', p_effective, v_open.start_date;
    end if;
    update public.player_team_history set end_date = p_effective - 1 where id = v_open.id;
  end if;

  insert into public.player_team_history (player_id, team, start_date, note)
  values (p_player_id, p_new_team, p_effective, coalesce(p_note, '轉隊'));

  update public.player_list set team = p_new_team where player_id = p_player_id and team is distinct from p_new_team;
end;
$$;

-- player_list.team 被改時自動記錄（生效日 = 台灣時間今天）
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

  select * into v_open from public.player_team_history where player_id = new.player_id and end_date is null for update;
  if found then
    if v_open.team = new.team then return new; end if;        -- record_player_transfer 已經處理過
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

drop trigger if exists player_team_history_trg on public.player_list;
create trigger player_team_history_trg
after insert or update of team on public.player_list
for each row execute function public.trg_player_team_history();

revoke all on function public.record_player_transfer(uuid, text, date, text) from public, anon, authenticated;
grant execute on function public.record_player_transfer(uuid, text, date, text) to service_role;
