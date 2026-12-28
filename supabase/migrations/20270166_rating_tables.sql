-- #484 玩家積分（PR 3）：戰績分的資料表。只建表，不寫入任何資料、不改既有資料表。可重複執行。
-- 還原：supabase/rollbacks/rollback_rating_tables.sql
--
-- manager_ratings        每位「有已結算對戰的玩家」目前的戰績分（新帳號 500，第一場結算時才有這一列）。
-- manager_rating_history 結算明細：每場對戰每位玩家一列（對 (matchup_id, manager_id) 唯一）。
--   · batch_date = 該場對戰的結束日；同一個結算日的所有對戰用「該日開始前」的戰績分與場數結算（不滾動），與處理順序無關。
--   · rating_before = 結算日開始前的分數；rating_after = rating_before + 這一場的 delta（同一天有多場時各列各自獨立，玩家結算日當天的最終分數以 manager_ratings 為準）。
--   · fingerprint = 結果指紋（雙方、勝者、和局、類別得分、週別、結束日、計分方式）。每日結算會整批重放並和這張表比對，
--     發現某場在之後被修正（update_matchup_scores 在對戰結束後 7 天內仍會重算），就從該結算日起整批刪掉重寫。
--   · 兩張表都是「可由對戰重放出來的衍生資料」：刪光重跑結果相同（冪等）。
-- 兩張表只有 service_role（網站後端）能讀寫；anon／authenticated 一律拒絕（之後的排行頁由網站後端讀取後回傳）。

create table if not exists public.manager_ratings (
  manager_id uuid primary key references public.managers(manager_id) on delete cascade,
  rating double precision not null default 500,
  games integer not null default 0,
  last_batch_date date,
  updated_at timestamptz not null default now()
);

create table if not exists public.manager_rating_history (
  id bigint generated always as identity primary key,
  matchup_id uuid not null,
  manager_id uuid not null references public.managers(manager_id) on delete cascade,
  opponent_id uuid not null,
  league_id uuid not null,
  week_number integer not null,
  batch_date date not null,
  rating_before double precision not null,
  rating_after double precision not null,
  games_before integer not null,
  expected double precision not null,
  score double precision not null,
  k double precision not null,
  delta double precision not null,
  playoff boolean not null default false,
  scoring_type text not null,
  result text not null check (result in ('win', 'tie', 'loss')),
  fingerprint text not null,
  settled_at timestamptz not null default now(),
  constraint manager_rating_history_matchup_manager_key unique (matchup_id, manager_id)
);
create index if not exists manager_rating_history_batch on public.manager_rating_history (batch_date);
create index if not exists manager_rating_history_manager_batch on public.manager_rating_history (manager_id, batch_date desc);

alter table public.manager_ratings enable row level security;
alter table public.manager_rating_history enable row level security;
revoke all on public.manager_ratings from public, anon, authenticated;
revoke all on public.manager_rating_history from public, anon, authenticated;
grant select, insert, update, delete on public.manager_ratings to service_role;
grant select, insert, update, delete on public.manager_rating_history to service_role;

comment on table public.manager_ratings is '玩家目前的戰績分（issue #484）；由每日結算 /api/cron/rating-settle 整批重放後寫入';
comment on table public.manager_rating_history is '戰績分結算明細，每場對戰每位玩家一列；可由 league_matchups 重放出來';

notify pgrst, 'reload schema';

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270166_rating_tables') on conflict do nothing;
