-- 球員持有率改由資料庫直接算（issue #34）
-- 為什麼：getRosterPercentageMap 以前要把「所有聯盟」的 league_player_ownership 全部分頁讀回伺服器再統計，
--   成本隨全站聯盟數成長，而且每個冷 isolate 都重做一次。改成資料庫 group by，API 只讀數百列的結果。
-- 規則（和原本 JS buildRosterPercentageMap 完全一致）：
--   分母 = league_settings 內、不在 test_league、且 league_statuses 狀態不是 'pre-draft' / 'drafting now'（要有狀態列）的聯盟數；
--   分子 = 該球員被「on team」（不分大小寫）持有的不同聯盟數，排除 test_league；
--   pct  = round(分子 / 分母 * 100)；分母 <= 0 時回傳空集合。
-- 只新增一個函式，不動任何資料表、不改任何資料。可重複執行。還原：rollback_roster_percentage_rpc.sql
-- 部署順序：這份 SQL 先執行，再部署網站程式（網站程式在函式不存在時會自動退回舊的讀法，不會壞）。

create or replace function public.get_roster_percentages()
returns table (player_id text, pct integer)
language sql
stable
as $$
  with total as (
    select count(*)::numeric as n
    from public.league_settings ls
    where not exists (select 1 from public.test_league t where t.league_id = ls.league_id)
      and exists (
        select 1 from public.league_statuses s
        where s.league_id = ls.league_id
          and s.status is distinct from 'pre-draft'
          and s.status is distinct from 'drafting now'
      )
  ),
  held as (
    select o.player_id::text as player_id, count(distinct o.league_id)::numeric as leagues
    from public.league_player_ownership o
    where lower(o.status) = 'on team'
      and not exists (select 1 from public.test_league t where t.league_id = o.league_id)
    group by o.player_id
  )
  select h.player_id, round(h.leagues / t.n * 100)::integer as pct
  from held h
  cross join total t
  where t.n > 0;
$$;

revoke all on function public.get_roster_percentages() from public, anon, authenticated;
grant execute on function public.get_roster_percentages() to service_role;
