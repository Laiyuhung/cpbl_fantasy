-- 中職官網比賽數據（box 頁）存放處：由排程把官網資料抓進來存著，玩家只讀這張表，不會直接打官網。
--   · 一場比賽一列，主鍵 (season, kind_code, game_no)：kind_code A＝一軍、D＝二軍、G＝熱身賽（春訓），game_no＝賽程表的 game_no
--   · data 是整理好的 JSON（逐局比分、每位打者的每個打席、投手成績、目前局面…，格式見 src/lib/cpblLive.js 的 normalize）
--   · finished＝官網顯示比賽結束；排程只會去抓「今天、已過開賽時間、finished 還是 false」的比賽，結束後就不再抓
--   · last_error：最近一次抓取失敗的原因（例如官網還沒有這場）
--   cpbl_scrape_state：抓取的「斷路器」。官網會擋太頻繁的來源，一被擋就記下 blocked_until，期間排程不再打官網。
--   只有 service role 能讀寫（API 是唯一入口）。可重複執行。

create table if not exists public.cpbl_game_boxscores (
  season       integer     not null,
  kind_code    text        not null check (kind_code ~ '^[A-Z]$'),
  game_no      integer     not null check (game_no >= 1),
  game_date    date,
  status       integer,
  status_text  text,
  finished     boolean     not null default false,
  data         jsonb,
  fetch_count  integer     not null default 0,
  fetched_at   timestamptz,
  finished_at  timestamptz,
  last_error   text,
  last_error_at timestamptz,
  primary key (season, kind_code, game_no)
);
create index if not exists cpbl_game_boxscores_date_idx on public.cpbl_game_boxscores (game_date);
create index if not exists cpbl_game_boxscores_unfinished_idx on public.cpbl_game_boxscores (game_date) where not finished;

create table if not exists public.cpbl_scrape_state (
  key           text        primary key,
  blocked_until timestamptz,
  last_error    text,
  updated_at    timestamptz not null default now()
);

alter table public.cpbl_game_boxscores enable row level security;
alter table public.cpbl_scrape_state enable row level security;
revoke all on public.cpbl_game_boxscores from anon, authenticated;
revoke all on public.cpbl_scrape_state from anon, authenticated;
grant all on public.cpbl_game_boxscores to service_role;
grant all on public.cpbl_scrape_state to service_role;

notify pgrst, 'reload schema';
