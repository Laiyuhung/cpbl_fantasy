-- 「同一個盟」跨賽季：歷年排名統整。
--   每一季的聯盟都是新建的（league_id 不同），所以原本系統不知道「2025 的王盟」和「2026 的王盟」是同一個盟。
--   這裡加一個「聯盟系列」series_id：同一個盟的各年聯盟共用同一個 series_id。
--   · 預設每個聯盟自己一個系列（series_id = league_id），不影響現有任何功能。
--   · 要把不同年的聯盟連成同一個盟：select public.link_league_series(array['<2025 的聯盟 id>', '<2026 的聯盟 id>']);
--   · 沒有完整資料的年度（例如 2025 只有名次）：select public.import_season_rankings('<系列 id>', 2025, '[{"rank":1,"nickname":"A","wins":10,"losses":5,"ties":1}, ...]'::jsonb);
--     rows 可以另外帶 manager_id（讓那位玩家看到「我」的標示，不會被公開）。
--   查看權限（在程式裡）：同一個盟的任何一年的成員，都看得到「這個盟各年的排名統整」；
--   但戰績、對戰、異動、選秀、設定等其他資訊，仍然只有「當年參加的玩家」與管理員看得到。
-- 可重複執行。

-- ── 1. 聯盟系列 ──────────────────────────────────────────────────
alter table public.archived_leagues add column if not exists series_id uuid;
update public.archived_leagues set series_id = league_id where series_id is null;

create or replace function public.trg_archived_leagues_series()
returns trigger
language plpgsql
as $$
begin
  new.series_id := coalesce(new.series_id, new.league_id);  -- 沒指定就自己一個系列（archive_season() 也走這裡）
  return new;
end;
$$;
drop trigger if exists archived_leagues_series_trg on public.archived_leagues;
create trigger archived_leagues_series_trg before insert on public.archived_leagues
  for each row execute function public.trg_archived_leagues_series();

alter table public.archived_leagues alter column series_id set not null;
create index if not exists archived_leagues_series_idx on public.archived_leagues (series_id);

-- ── 2. 沒有完整聯盟資料的年度排名（例如 2025 只有最終名次） ─────────────────────
create table if not exists public.archived_season_rankings (
  series_id  uuid    not null,
  season     integer not null,
  rank       integer not null check (rank >= 1),
  nickname   text    not null,
  manager_id uuid,                 -- 選填：有填，這位玩家看到的名單裡那一列會標「我」（不會對外公開）
  wins       integer,
  losses     integer,
  ties       integer,
  note       text,
  primary key (series_id, season, rank)
);
create index if not exists archived_season_rankings_series_idx on public.archived_season_rankings (series_id);
alter table public.archived_season_rankings enable row level security;
revoke all on public.archived_season_rankings from anon, authenticated;
grant all on public.archived_season_rankings to service_role;

-- ── 3. 管理用函式（只有 service role 能呼叫；在 Supabase SQL Editor 以管理員身分執行） ──
-- 把幾個聯盟連成同一個盟：全部改用第一個聯盟的 series_id。回傳這個系列的 id。
create or replace function public.link_league_series(p_league_ids uuid[])
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_series uuid;
  v_missing int;
begin
  if p_league_ids is null or array_length(p_league_ids, 1) is null then raise exception '請提供聯盟 id'; end if;
  select count(*) into v_missing from unnest(p_league_ids) x(id) where not exists (select 1 from public.archived_leagues a where a.league_id = x.id);
  if v_missing > 0 then raise exception '有 % 個聯盟還沒封存（不在 archived_leagues），不能連結', v_missing; end if;
  select series_id into v_series from public.archived_leagues where league_id = p_league_ids[1];
  -- 同一個系列裡同一賽季不能有兩個聯盟
  if exists (
    select 1 from (
      select a.season from public.archived_leagues a
      where a.league_id = any(p_league_ids) or a.series_id in (select series_id from public.archived_leagues where league_id = any(p_league_ids))
      group by a.season having count(*) > 1
    ) d
  ) then raise exception '這些聯盟裡有兩個以上在同一個賽季，不能連成同一個盟'; end if;
  update public.archived_leagues set series_id = v_series
   where league_id = any(p_league_ids) or series_id in (select series_id from public.archived_leagues where league_id = any(p_league_ids));
  return v_series;
end;
$$;

-- 匯入（取代）某個系列某一年的排名。p_rows 例：[{"rank":1,"nickname":"王來嘲","wins":201,"losses":167,"ties":28}]
create or replace function public.import_season_rankings(p_series_id uuid, p_season integer, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare n integer;
begin
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception 'p_rows 必須是非空的 JSON 陣列'; end if;
  if not exists (select 1 from public.archived_leagues where series_id = p_series_id) then raise exception '找不到這個系列（archived_leagues 沒有 series_id = %）', p_series_id; end if;
  if exists (select 1 from public.archived_leagues where series_id = p_series_id and season = p_season) then
    raise exception '這個系列的 % 賽季已經有完整的聯盟資料，不需要另外匯入排名', p_season;
  end if;
  delete from public.archived_season_rankings where series_id = p_series_id and season = p_season;
  insert into public.archived_season_rankings (series_id, season, rank, nickname, manager_id, wins, losses, ties, note)
  select p_series_id, p_season, (r->>'rank')::int, r->>'nickname', nullif(r->>'manager_id', '')::uuid, nullif(r->>'wins', '')::int, nullif(r->>'losses', '')::int, nullif(r->>'ties', '')::int, r->>'note'
  from jsonb_array_elements(p_rows) r;
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function public.link_league_series(uuid[]) from public, anon, authenticated;
revoke all on function public.import_season_rankings(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.link_league_series(uuid[]) to service_role;
grant execute on function public.import_season_rankings(uuid, integer, jsonb) to service_role;

notify pgrst, 'reload schema';
