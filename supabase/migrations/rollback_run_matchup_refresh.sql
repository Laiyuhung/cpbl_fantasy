-- 還原 20261216_run_matchup_refresh.sql：刪掉換日排程與函式。原本每小時的 update-matchup-scores-job 本來就沒被動過。
do $$
begin
  if exists (select 1 from cron.job where jobname = 'matchup-rollover') then
    perform cron.unschedule('matchup-rollover');
  end if;
end $$;
drop function if exists public.run_matchup_refresh();
