-- 還原 20261214_consolidate_cron_jobs.sql：刪掉 3 個合併後的排程與函式，把原本的 6 個排程加回來（名稱、時間、指令都和原本一樣）。
-- 原本的各個函式（fn_reset_failed_drafts、auto_generate_draft_picks、auto_cancel_expired_trades、process_accepted_trades）沒有被改動。
do $$
declare
  j text;
begin
  foreach j in array array['refresh-league-standings', 'draft-maintenance', 'trade-cycle'] loop
    if exists (select 1 from cron.job where jobname = j) then
      perform cron.unschedule(j);
    end if;
  end loop;
  perform cron.schedule('refresh-standings-15-min', '10,25,40,55 * * * *', 'REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_league_standings');
  perform cron.schedule('refresh-live-standings-15-min', '10,25,40,55 * * * *', 'REFRESH MATERIALIZED VIEW CONCURRENTLY public.mv_live_league_standings');
  perform cron.schedule('reset-failed-drafts-job', '0 * * * *', 'SELECT public.fn_reset_failed_drafts();');
  perform cron.schedule('auto-generate-picks', '*/30 * * * *', 'SELECT auto_generate_draft_picks();');
  perform cron.schedule('cancel-expired-trades-task', '0 16 * * *', 'SELECT public.auto_cancel_expired_trades();');
  perform cron.schedule('process-trades-every-5-mins', '*/5 * * * *', 'SELECT process_accepted_trades();');
end $$;
drop function if exists public.refresh_league_standings();
drop function if exists public.run_draft_maintenance();
drop function if exists public.run_trade_cycle();
