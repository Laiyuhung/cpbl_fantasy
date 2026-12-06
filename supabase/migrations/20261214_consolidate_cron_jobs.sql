-- 排程整合：同性質、可以一起跑的排程合併成一個函式＋一個排程，13 個排程變 10 個（Waiver 的 5 個變 1 個已在 20261213 完成）。
--   1. refresh-standings-15-min ＋ refresh-live-standings-15-min（兩個都是每小時 :10 :25 :40 :55 刷新物化視圖，原本是直接寫 REFRESH 指令）
--        → refresh_league_standings()，排程 refresh-league-standings（時間不變）
--   2. reset-failed-drafts-job（每小時）＋ auto-generate-picks（每 30 分鐘）
--        → run_draft_maintenance()：先重置失敗的選秀，再產生 12 小時內要開始的選秀籤表；排程 draft-maintenance（每 30 分鐘）
--        注意：重置原本每小時 :00 跑一次，變成每 30 分鐘一次，只是比較早偵測到「開始超過 30 分鐘還沒人選」的聯盟，條件與動作不變。
--   3. cancel-expired-trades-task（每天台灣 00:00）＋ process-trades-every-5-mins（每 5 分鐘）
--        → run_trade_cycle()：先取消過期交易（超過交易大限、或賽季結束隔天），再處理已接受的交易；排程 trade-cycle（每 5 分鐘）
--        取消原本每天 00:00 跑一次，變成每 5 分鐘一次，但判斷是「今天 ＞ 截止日」，所以實際上還是在台灣日期換日後的 5 分鐘內取消。
--        先取消再處理＝已接受但過期的交易不會被履行（跟 process_accepted_trades 自己的截止日判斷一致）。
-- 每個函式裡的步驟各自放在子交易：前一步出錯不會擋住後一步，錯誤記在回傳的 jsonb（同時 RAISE WARNING）。
-- 原本的各個函式都原樣保留，要手動單跑隨時可以。
-- 保留不動的排程（時間或性質不同）：draft-tick（每 10 秒）、update-matchup-scores-job、update-league-status-every-15-mins、
--   daily-standings-and-eligibility-refresh、apply-player-transfers、purge-cron-run-history、waiver-cycle。
-- 還原：rollback_consolidate_cron_jobs.sql。

create or replace function public.refresh_league_standings()
 returns jsonb
 language plpgsql
as $function$
declare
  v_err jsonb := '{}'::jsonb;
begin
  begin
    refresh materialized view concurrently public.mv_league_standings;
  exception when others then
    v_err := v_err || jsonb_build_object('mv_league_standings', sqlerrm);
    raise warning '[refresh_league_standings] mv_league_standings 失敗：%', sqlerrm;
  end;
  begin
    refresh materialized view concurrently public.mv_live_league_standings;
  exception when others then
    v_err := v_err || jsonb_build_object('mv_live_league_standings', sqlerrm);
    raise warning '[refresh_league_standings] mv_live_league_standings 失敗：%', sqlerrm;
  end;
  return jsonb_build_object('ok', v_err = '{}'::jsonb, 'errors', v_err);
end;
$function$;

create or replace function public.run_draft_maintenance()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'pg_temp'
as $function$
declare
  v_err jsonb := '{}'::jsonb;
begin
  begin
    perform public.fn_reset_failed_drafts();
  exception when others then
    v_err := v_err || jsonb_build_object('fn_reset_failed_drafts', sqlerrm);
    raise warning '[run_draft_maintenance] fn_reset_failed_drafts 失敗：%', sqlerrm;
  end;
  begin
    perform public.auto_generate_draft_picks();
  exception when others then
    v_err := v_err || jsonb_build_object('auto_generate_draft_picks', sqlerrm);
    raise warning '[run_draft_maintenance] auto_generate_draft_picks 失敗：%', sqlerrm;
  end;
  return jsonb_build_object('ok', v_err = '{}'::jsonb, 'errors', v_err);
end;
$function$;

create or replace function public.run_trade_cycle()
 returns jsonb
 language plpgsql
as $function$
declare
  v_err jsonb := '{}'::jsonb;
begin
  begin
    perform public.auto_cancel_expired_trades();   -- 先取消過期的
  exception when others then
    v_err := v_err || jsonb_build_object('auto_cancel_expired_trades', sqlerrm);
    raise warning '[run_trade_cycle] auto_cancel_expired_trades 失敗：%', sqlerrm;
  end;
  begin
    perform public.process_accepted_trades();      -- 再履行已接受的
  exception when others then
    v_err := v_err || jsonb_build_object('process_accepted_trades', sqlerrm);
    raise warning '[run_trade_cycle] process_accepted_trades 失敗：%', sqlerrm;
  end;
  return jsonb_build_object('ok', v_err = '{}'::jsonb, 'errors', v_err);
end;
$function$;

do $$
declare
  j text;
begin
  foreach j in array array[
    'refresh-standings-15-min', 'refresh-live-standings-15-min', 'refresh-league-standings',
    'reset-failed-drafts-job', 'auto-generate-picks', 'draft-maintenance',
    'cancel-expired-trades-task', 'process-trades-every-5-mins', 'trade-cycle'
  ] loop
    if exists (select 1 from cron.job where jobname = j) then
      perform cron.unschedule(j);
    end if;
  end loop;
  perform cron.schedule('refresh-league-standings', '10,25,40,55 * * * *', 'select public.refresh_league_standings();');
  perform cron.schedule('draft-maintenance', '*/30 * * * *', 'select public.run_draft_maintenance();');
  perform cron.schedule('trade-cycle', '*/5 * * * *', 'select public.run_trade_cycle();');
end $$;
