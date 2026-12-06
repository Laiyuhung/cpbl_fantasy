-- 把「哪場比賽哪一隊登錄過」改成直接從數據本身推算，不再維護 stats_entry_log 這張獨立的紀錄表。
-- 原本的問題：登錄紀錄表跟數據表是兩份獨立資料，要靠後台頁面在登錄完「另外」寫一筆；寫漏、數據被刪或手動修改時兩邊就對不上
--   （實際查過：有 3 個「日期＋球隊」有數據卻沒有登錄紀錄）。
-- 新做法：
--   1. batting_stats、pitching_stats 各新增兩欄：game_uuid（這筆數據屬於哪一場比賽）、team（這筆數據屬於哪一隊，登錄當下的球隊）。
--      「登錄過」＝數據表裡有這場這隊的數據。數據在、登錄就在；數據被刪，登錄狀態自動跟著消失，不會再不同步。
--   2. 回填既有數據：用轉隊歷史（player_team_on）算出球隊，再用「日期＋軍別＋球隊」找到唯一的那場比賽；
--      找不到唯一一場的（例如雙重賽、批次匯入、模擬賽程）game_uuid 留空，視為「舊式」數據，見第 4 點。
--   3. 防重複登錄交給資料庫：(game_uuid, player_id) 部分唯一索引——同一場比賽同一位球員不能有兩筆，
--      所以同一隊同一場不可能被登錄兩次（原本靠 stats_entry_log 的 UNIQUE(game_uuid, team)）。
--      game_uuid 外鍵不連動刪除：已有數據的比賽不能被刪掉（後台本來就擋，現在連資料庫也擋）。
--   4. 視圖 stats_entry_log（唯讀，欄位 game_uuid、team）取代原本的資料表，所以讀取它的程式不用改：
--        · 有 game_uuid 的數據：直接就是 (game_uuid, team)
--        · 舊式數據（game_uuid 空白）：用「日期＋軍別＋球隊」對應到那天該隊所有沒延賽的比賽（等於舊紀錄的效果；
--          雙重賽會兩場都算已登錄，跟原本一樣）
--   5. 原本的資料表改名 stats_entry_log_archive 保留（1256 筆原封不動，確定不需要再自己刪）。
-- 後台「數據登錄」頁改成登錄時把 game_uuid、team 一起寫進數據（不再另外寫登錄紀錄）。
-- 整份在同一個交易裡；可重複執行。還原：rollback_stats_entry_log_from_stats.sql。

begin;

-- 1. 新欄位
alter table public.batting_stats  add column if not exists game_uuid uuid;
alter table public.batting_stats  add column if not exists team text;
alter table public.pitching_stats add column if not exists game_uuid uuid;
alter table public.pitching_stats add column if not exists team text;

-- 2. 回填球隊（登錄當天他屬於哪一隊）
update public.batting_stats  set team = public.player_team_on(player_id, game_date) where team is null and game_uuid is null;
update public.pitching_stats set team = public.player_team_on(player_id, game_date) where team is null and game_uuid is null;

-- 2b. 回填比賽：同一天、同軍別、同一隊只有「唯一一場」沒延賽的比賽才指派（雙重賽等留空）
with sides as (
  select uuid, date, coalesce(major_game, true) as major, away as team from public.cpbl_schedule where not is_postponed
  union all
  select uuid, date, coalesce(major_game, true), home from public.cpbl_schedule where not is_postponed
), uniq as (
  select date, major, team, (array_agg(uuid))[1] as uuid
  from sides group by date, major, team having count(*) = 1
)
update public.batting_stats b set game_uuid = u.uuid
from uniq u
where b.game_uuid is null and b.game_date = u.date and b.is_major = u.major and b.team = u.team;

with sides as (
  select uuid, date, coalesce(major_game, true) as major, away as team from public.cpbl_schedule where not is_postponed
  union all
  select uuid, date, coalesce(major_game, true), home from public.cpbl_schedule where not is_postponed
), uniq as (
  select date, major, team, (array_agg(uuid))[1] as uuid
  from sides group by date, major, team having count(*) = 1
)
update public.pitching_stats p set game_uuid = u.uuid
from uniq u
where p.game_uuid is null and p.game_date = u.date and p.is_major = u.major and p.team = u.team;

-- 3. 外鍵與索引
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'batting_stats_game_uuid_fkey') then
    alter table public.batting_stats add constraint batting_stats_game_uuid_fkey foreign key (game_uuid) references public.cpbl_schedule (uuid) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'pitching_stats_game_uuid_fkey') then
    alter table public.pitching_stats add constraint pitching_stats_game_uuid_fkey foreign key (game_uuid) references public.cpbl_schedule (uuid) on delete restrict;
  end if;
end $$;
create unique index if not exists batting_stats_game_player_uniq  on public.batting_stats  (game_uuid, player_id) where game_uuid is not null;
create unique index if not exists pitching_stats_game_player_uniq on public.pitching_stats (game_uuid, player_id) where game_uuid is not null;
create index if not exists idx_batting_stats_game_uuid  on public.batting_stats  (game_uuid) where game_uuid is not null;
create index if not exists idx_pitching_stats_game_uuid on public.pitching_stats (game_uuid) where game_uuid is not null;

-- 4/5. 原本的資料表改名封存，同名的視圖取代它
do $$
begin
  if (select relkind from pg_class where oid = to_regclass('public.stats_entry_log')) = 'r' then
    alter table public.stats_entry_log rename to stats_entry_log_archive;
  end if;
end $$;

create or replace view public.stats_entry_log with (security_invoker = true) as
  select game_uuid, team from public.batting_stats where game_uuid is not null and team is not null
  union
  select game_uuid, team from public.pitching_stats where game_uuid is not null and team is not null
  union
  select s.uuid, l.team
  from (
    select distinct game_date, is_major, coalesce(team, public.player_team_on(player_id, game_date)) as team
    from (
      select game_date, is_major, team, player_id from public.batting_stats  where game_uuid is null
      union all
      select game_date, is_major, team, player_id from public.pitching_stats where game_uuid is null
    ) x
  ) l
  join public.cpbl_schedule s
    on s.date = l.game_date and coalesce(s.major_game, true) = l.is_major and not s.is_postponed and l.team in (s.home, s.away);

revoke all on public.stats_entry_log from anon, authenticated;
grant select on public.stats_entry_log to service_role;

commit;
