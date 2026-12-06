-- 還原 20261213_run_waiver_cycle.sql：刪掉合併後的排程與函式，把原本的 5 個排程加回來（名稱、時間、指令都和原本一樣）。
-- process_daily_waivers() 與 clear_unclaimed_waivers_to_fa() 本來就沒被這份改動（process_daily_waivers 的旗標重設是 20261212 的事）。
do $$
begin
  if exists (select 1 from cron.job where jobname = 'waiver-cycle') then
    perform cron.unschedule('waiver-cycle');
  end if;
  perform cron.schedule('daily-waiver-processing', '*/10 * * * *', 'SELECT process_daily_waivers();');
  perform cron.schedule('clear-unclaimed-waivers-at-0100', '0 17 * * *', 'SELECT clear_unclaimed_waivers_to_fa();');
  perform cron.schedule('clear-unclaimed-waivers-at-0200-cst', '0 18 * * *', 'SELECT clear_unclaimed_waivers_to_fa();');
  perform cron.schedule('clear-unclaimed-waivers-at-0215-cst', '15 18 * * *', 'SELECT clear_unclaimed_waivers_to_fa();');
  perform cron.schedule('clear-unclaimed-waivers-at-0230-cst', '30 18 * * *', 'SELECT clear_unclaimed_waivers_to_fa();');
end $$;
drop function if exists public.run_waiver_cycle();
