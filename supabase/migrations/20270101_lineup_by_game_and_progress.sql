-- 先發打序改用「場次」對應（雙重賽不再互相覆蓋）＋官網打序自動登錄＋比賽進度指紋（偵測延賽／雨延停擺）。可重複執行。
-- 還原：rollback_lineup_by_game_and_progress.sql
-- 前提：已執行 20261231_cpbl_live_sync.sql（沒有也不會出錯，只是少了設定欄位）。

-- 1. 先發打序：加場次與來源。舊資料 game_no 空白、source＝manual（都是手動登錄的）
alter table public.starting_lineup add column if not exists game_no integer;
alter table public.starting_lineup add column if not exists source text not null default 'manual';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'starting_lineup_source_check') then
    alter table public.starting_lineup add constraint starting_lineup_source_check check (source in ('manual', 'auto'));
  end if;
end $$;
create index if not exists starting_lineup_date_team_idx on public.starting_lineup (date, team, game_no);

-- 2. 官網打序快照：記錄「上次看到的官網打序」，用來判斷官網有沒有更動（沒更動就不覆寫手動調整）
create table if not exists public.starting_lineup_official (
  game_date  date    not null,
  game_no    integer not null,
  team       text    not null,
  lineup     jsonb   not null default '[]',
  hash       text,
  status     text    not null,           -- inserted／same／overwritten／kept／unresolved
  note       text,
  seen_at    timestamptz,
  changed_at timestamptz,
  applied_at timestamptz,
  primary key (game_date, game_no, team)
);
alter table public.starting_lineup_official enable row level security;
revoke all on public.starting_lineup_official from anon, authenticated;
grant all on public.starting_lineup_official to service_role;

-- 3. 比賽進度指紋：比分／局數／出局／球數有變才更新 progress_at；很久沒變＝暫停或停擺
alter table public.cpbl_game_boxscores add column if not exists progress_sig text;
alter table public.cpbl_game_boxscores add column if not exists progress_at timestamptz;

-- 4. 即時同步設定：打序同步開關、卡住判定
do $$ begin
  if to_regclass('public.cpbl_live_config') is not null then
    alter table public.cpbl_live_config add column if not exists sync_lineup boolean not null default true;
    alter table public.cpbl_live_config add column if not exists stall_minutes integer not null default 40 check (stall_minutes between 0 and 600);
    alter table public.cpbl_live_config add column if not exists stalled_interval_min integer not null default 15 check (stalled_interval_min between 1 and 120);
  end if;
end $$;

notify pgrst, 'reload schema';
