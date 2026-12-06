-- run_matchup_refresh()：對戰比分結算 ＋ 排名刷新，合成一個呼叫。
--   · 步驟固定：先 update_matchup_scores()（重算對戰比分、勝負），再刷新兩個排名物化視圖（排名依賴對戰結果，所以順序不能反）。
--   · 兩步各自放在子交易：前一步出錯不會擋住後一步，錯誤記在回傳的 jsonb（同時 RAISE WARNING）。
--   · 排名視圖直接寫在函式裡（不依賴 20261214 的 refresh_league_standings），所以不管有沒有跑過 20261214 都能用。
-- 誰會呼叫：
--   1. 後台「數據登錄」頁：每場數據登錄成功後（背景、不阻擋登錄），以及頁面上的「手動觸發」按鈕——經由 /api/admin/update-matchup-scores。
--   2. 新排程 matchup-rollover：每天台灣 00:02 一次。原因：update_matchup_scores 用「台灣今天的日期」判斷一週是否結束
--      （今天 ＞ 這週結束日才算結束，包含局數不足的判定），日期一換就要立刻跑一次把上一週定案；
--      不能只靠登錄觸發（換日後沒有人登錄就不會結算）。這個排程每天都跑、不管今天是不是週末，因為函式本身是冪等的，只有該定案的才會定案。
-- 原本每小時整點的 update-matchup-scores-job 刻意保留當保險（只花約 0.2 秒；登錄頁的背景呼叫萬一失敗，最多一小時內也會補上）。
-- 實測成本：update_matchup_scores 約 0.2 秒、兩個排名視圖各約 0.1～0.2 秒。
-- 可重複執行。還原：rollback_run_matchup_refresh.sql。

create or replace function public.run_matchup_refresh()
 returns jsonb
 language plpgsql
as $function$
declare
  v_started timestamptz := clock_timestamp();
  v_err jsonb := '{}'::jsonb;
begin
  begin
    perform public.update_matchup_scores();
  exception when others then
    v_err := v_err || jsonb_build_object('update_matchup_scores', sqlerrm);
    raise warning '[run_matchup_refresh] update_matchup_scores 失敗：%', sqlerrm;
  end;
  begin
    refresh materialized view concurrently public.mv_league_standings;
  exception when others then
    v_err := v_err || jsonb_build_object('mv_league_standings', sqlerrm);
    raise warning '[run_matchup_refresh] mv_league_standings 失敗：%', sqlerrm;
  end;
  begin
    refresh materialized view concurrently public.mv_live_league_standings;
  exception when others then
    v_err := v_err || jsonb_build_object('mv_live_league_standings', sqlerrm);
    raise warning '[run_matchup_refresh] mv_live_league_standings 失敗：%', sqlerrm;
  end;
  return jsonb_build_object(
    'ok', v_err = '{}'::jsonb,
    'errors', v_err,
    'seconds', round(extract(epoch from clock_timestamp() - v_started)::numeric, 2)
  );
end;
$function$;

-- 換日排程：每天台灣 00:02（UTC 16:02）
do $$
begin
  if exists (select 1 from cron.job where jobname = 'matchup-rollover') then
    perform cron.unschedule('matchup-rollover');
  end if;
  perform cron.schedule('matchup-rollover', '2 16 * * *', 'select public.run_matchup_refresh();');
end $$;
