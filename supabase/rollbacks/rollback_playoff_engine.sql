-- 還原 20261221_playoff_engine.sql
-- 注意：引擎自動排出的季後賽資料（league_playoff_bracket.engine = 2 的列與對應的 league_matchups）不會被刪，要刪請自行確認後再刪。
do $$
begin
  if exists (select 1 from cron.job where jobname = 'playoff-cycle') then
    perform cron.unschedule('playoff-cycle');
  end if;
end $$;

drop function if exists public.run_playoff_cycle();
drop function if exists public.playoff_cycle_league(uuid);
drop function if exists public.playoff_plan(uuid);
drop function if exists public.playoff_engine(uuid, uuid[], int, int, int[], boolean, boolean);
drop function if exists public.playoff_std_order(int);

-- 欄位保留（無害）；真的要移除再執行：
-- alter table public.league_matchups drop column if exists tiebreak_winner_id;
-- alter table public.league_playoff_bracket drop column if exists engine;
