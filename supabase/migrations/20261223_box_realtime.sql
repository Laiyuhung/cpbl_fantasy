-- 官網數據（cpbl_game_boxscores）有新資料時，推送給前端（Supabase Realtime），/roster 與對戰頁的「官網數據」模式才不用一直輪詢。
--
-- 為什麼不直接訂閱 cpbl_game_boxscores：那張表每列的 data 是整場逐局 JSON（很大），而且 RLS 開著、沒有開放 anon 讀取。
--   改成「小訊號表」：每場比賽一列，只記「哪一場、哪一天、什麼時候有新資料」。cpbl_game_boxscores 的 data／finished／status 有實際變動時，
--   由觸發器更新這張表；前端訂閱這張表，收到訊號再用原本的 API 取資料。
-- 設計：
--   · 只在內容真的變了才發訊號（爬到一樣的資料不會吵前端）。
--   · 觸發器失敗不影響爬蟲寫入（內部攔截例外）。
--   · 只有 SELECT 開放給 anon／authenticated（內容只有場次與時間，不含數據）；寫入只有觸發器（security definer）。
-- 還原：supabase/migrations/rollback_box_realtime.sql

create table if not exists public.cpbl_box_updates (
  season     int         not null,
  kind_code  text        not null,
  game_no    int         not null,
  game_date  date,
  finished   boolean     not null default false,
  updated_at timestamptz not null default now(),
  primary key (season, kind_code, game_no)
);

alter table public.cpbl_box_updates enable row level security;
revoke all on public.cpbl_box_updates from anon, authenticated;
grant select on public.cpbl_box_updates to anon, authenticated;
drop policy if exists cpbl_box_updates_realtime_read on public.cpbl_box_updates;
create policy cpbl_box_updates_realtime_read on public.cpbl_box_updates for select to anon, authenticated using (true);

create or replace function public.cpbl_box_touch()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  begin
    if tg_op = 'UPDATE'
       and new.data is not distinct from old.data
       and new.finished is not distinct from old.finished
       and new.status is not distinct from old.status then
      return new; -- 沒有實際變動，不發訊號
    end if;
    insert into public.cpbl_box_updates (season, kind_code, game_no, game_date, finished, updated_at)
    values (new.season, new.kind_code, new.game_no, new.game_date, coalesce(new.finished, false), now())
    on conflict (season, kind_code, game_no)
    do update set game_date = excluded.game_date, finished = excluded.finished, updated_at = now();
  exception when others then
    null; -- 訊號表出問題也不能擋住爬蟲寫入
  end;
  return new;
end;
$$;

drop trigger if exists trg_cpbl_box_touch on public.cpbl_game_boxscores;
create trigger trg_cpbl_box_touch
  after insert or update on public.cpbl_game_boxscores
  for each row execute function public.cpbl_box_touch();

-- 加進 Realtime 發布清單
do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'cpbl_box_updates') then
    alter publication supabase_realtime add table public.cpbl_box_updates;
  end if;
end $$;
