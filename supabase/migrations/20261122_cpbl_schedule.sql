-- 新的跨賽季賽程表 cpbl_schedule：之後各賽季的賽程都放這張，用 season 欄位區分。
-- 舊的 cpbl_schedule_2026 完全不動（現有功能照舊讀它），之後再逐步把程式改讀新表、把 2026 的資料搬過來。
--   · 欄位與 cpbl_schedule_2026 相同，另外多一個 season（由 date 自動算出，不用手動填）。
--   · 只有 service role 能讀寫（與其他資料表一樣，API 是唯一入口）。
--   · 這份 SQL 只建表，不搬資料；要搬 2026 的資料請見最下面註解中的語法。
-- 可重複執行。

create table if not exists public.cpbl_schedule (
  like public.cpbl_schedule_2026 including defaults including constraints,
  season integer generated always as ((extract(year from date))::integer) stored
);

-- 主鍵與索引（名稱特別取，避免跟 cpbl_schedule_2026 原本的 cpbl_schedule_pkey 撞名）
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.cpbl_schedule'::regclass and contype = 'p') then
    alter table public.cpbl_schedule add constraint cpbl_schedule_pk primary key (uuid);
  end if;
end $$;
create index if not exists idx_cpbl_schedule_date on public.cpbl_schedule (date);
create index if not exists idx_cpbl_schedule_season_date on public.cpbl_schedule (season, date);

alter table public.cpbl_schedule enable row level security;
revoke all on public.cpbl_schedule from anon, authenticated;
grant all on public.cpbl_schedule to service_role;

-- ── 之後要把 2026 的資料搬進來時（確認新表程式都上線後再執行；可重複執行，不會重複插入）──
-- insert into public.cpbl_schedule (uuid, date, game_no, time, away, home, stadium, is_postponed, original_schedule_uuid, remark, created_at, away_team_score, home_team_score, major_game, stage)
-- select uuid, date, game_no, time, away, home, stadium, is_postponed, original_schedule_uuid, remark, created_at, away_team_score, home_team_score, major_game, stage
-- from public.cpbl_schedule_2026
-- on conflict (uuid) do nothing;
