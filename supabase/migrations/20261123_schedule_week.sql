-- 跨賽季的週次表 schedule_week：2027 起的「對戰週」與「異動週」都放這張，用 season 區分賽季、kind 區分種類。
-- 舊的 schedule_date（對戰週）、add_date（異動週）完全不動，2026 賽季繼續讀它們。
--   · kind = 'matchup'：Fantasy 對戰週（一週可以長達 14 天）。
--   · kind = 'add'    ：異動週，Add 次數每個異動週重設；一個對戰週可以拆成多個異動週（例如 14 天拆成 7 + 7），
--                       用 matchup_week_id 標示它屬於哪個對戰週（選填）。
--   · week_id 是「該賽季、該種類」內的週次編號，從 1 開始，不再需要 101、102 這種特殊編號；補賽或明星賽週可以寫在 label（名稱）。
--   · 只有 service role 能讀寫（與其他資料表一樣，API 是唯一入口）。
-- 這份 SQL 只建表、不放資料；2027 的資料請到後台「週次管理」頁產生初稿、微調後儲存。
-- 可重複執行。

create table if not exists public.schedule_week (
  season          integer     not null check (season between 2000 and 2200),
  kind            text        not null check (kind in ('matchup', 'add')),
  week_id         integer     not null check (week_id >= 1),
  week_start      date        not null,
  week_end        date        not null,
  label           text,
  matchup_week_id integer,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint schedule_week_pk primary key (season, kind, week_id),
  constraint schedule_week_range_chk check (week_end >= week_start),
  constraint schedule_week_matchup_ref_chk check (kind = 'add' or matchup_week_id is null)
);

create index if not exists idx_schedule_week_season_kind_start on public.schedule_week (season, kind, week_start);

alter table public.schedule_week enable row level security;
revoke all on public.schedule_week from anon, authenticated;
grant all on public.schedule_week to service_role;
