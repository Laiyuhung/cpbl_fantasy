-- Waiver 處理合併成一個函式 run_waiver_cycle()，排程從 5 個變成 1 個。
--
-- 為什麼原本要排四個清理時間（01:00、02:00、02:15、02:30）？
--   不是 Supabase 逾時：排程紀錄裡 process_daily_waivers 平均 0.07 秒、clear_unclaimed_waivers_to_fa 平均 0.05 秒、
--   522 次執行 0 次失敗；資料量（約 400 位 Waiver 球員、1300 筆申請）也很小。
--   真正的原因是處理方式：process_daily_waivers 每次執行，每位玩家「最多成功一筆」就換下一位（公平輪流），
--   同一位玩家的下一筆要等 10 分鐘後的下一輪。所以一天的申請要跑好幾輪（每個玩家最多的申請筆數那麼多輪）才處理完，
--   而清理（把沒人申請的 Waiver 球員轉成 FA）必須等所有輪次跑完才能做——時間抓不準，就多排幾個時間點當保險。
--   清理本身有「該球員沒有 pending 申請才刪」的保護，所以太早跑不會出事，只是會漏掉。
--
-- 新做法：run_waiver_cycle() 在一次呼叫裡
--   1. 重複執行 process_daily_waivers()（每一輪都是原本的邏輯與公平順序），直到今天沒有 pending、或這一輪沒有任何進展
--      （例如球員今天比賽已經開打被略過）、或超過時間上限（50 秒）／輪數上限（100 輪）——沒處理完的下一個 10 分鐘會接著做。
--   2. 每一輪放在自己的子交易裡：某一輪出錯只會讓那一輪回滾，前面已經完成的輪次保留，並且停止這次呼叫（錯誤會記在回傳值）。
--   3. 台灣時間 01:00 以後才做清理（clear_unclaimed_waivers_to_fa()）：維持「凌晨 1 點以後才解凍」的原本時間。
--   回傳 jsonb：輪數、處理前後的 pending 數、有沒有清理、是否被時間上限截斷、錯誤訊息。
-- 排程：原本的 daily-waiver-processing（每 10 分鐘）與四個 clear-unclaimed-waivers-* 全部刪掉，換成一個
--   waiver-cycle（每 10 分鐘執行 run_waiver_cycle()）。處理申請的頻率沒變（每 10 分鐘，晚送出的申請仍會在 10 分鐘內處理），
--   但現在一次就會把所有輪次跑完，不用再等好幾個 10 分鐘。
-- 前置：先執行 20261212_waiver_reset_per_claim_flags.sql（修正跨聯盟旗標污染）。
-- process_daily_waivers() 與 clear_unclaimed_waivers_to_fa() 原樣保留（合併函式只是呼叫它們），要手動單跑隨時可以。
-- 還原：rollback_run_waiver_cycle.sql（刪掉新函式與新排程、把原本 5 個排程加回來）。

create or replace function public.run_waiver_cycle()
 returns jsonb
 language plpgsql
as $function$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  v_started timestamptz := clock_timestamp();
  v_rounds int := 0;
  v_before int;
  v_after int;
  v_first int;
  v_cleared boolean := false;
  v_truncated boolean := false;
  v_error text := null;
  c_max_rounds constant int := 100;
  c_budget interval := interval '50 seconds';
begin
  select count(*) into v_before from public.waiver_claims where status = 'pending' and off_waiver = v_today;
  v_first := v_before;

  while v_before > 0 loop
    if v_rounds >= c_max_rounds or clock_timestamp() - v_started > c_budget then
      v_truncated := true;
      exit;
    end if;

    begin
      perform public.process_daily_waivers();   -- 一輪：每位玩家最多成功一筆，維持原本公平順序
    exception when others then
      v_error := sqlerrm;                        -- 只回滾這一輪；前面的輪次保留
      raise warning '[run_waiver_cycle] 第 % 輪失敗：%', v_rounds + 1, sqlerrm;
      exit;
    end;
    v_rounds := v_rounds + 1;

    select count(*) into v_after from public.waiver_claims where status = 'pending' and off_waiver = v_today;
    exit when v_after >= v_before;               -- 這一輪沒有任何進展（例如比賽已開打被略過）就停，不空轉
    v_before := v_after;
  end loop;

  select count(*) into v_after from public.waiver_claims where status = 'pending' and off_waiver = v_today;

  -- 台灣 01:00 以後才把「沒人申請」的 Waiver 球員轉成 FA（原本最早的清理時間就是 01:00）
  if extract(hour from now() at time zone 'Asia/Taipei') >= 1 then
    perform public.clear_unclaimed_waivers_to_fa();
    v_cleared := true;
  end if;

  return jsonb_build_object(
    'date', v_today,
    'pending_start', v_first,
    'pending_end', v_after,
    'rounds', v_rounds,
    'cleared', v_cleared,
    'truncated', v_truncated,
    'error', v_error,
    'seconds', round(extract(epoch from clock_timestamp() - v_started)::numeric, 2)
  );
end;
$function$;

-- 排程：5 個換成 1 個
do $$
declare
  j text;
begin
  foreach j in array array['daily-waiver-processing', 'clear-unclaimed-waivers-at-0100', 'clear-unclaimed-waivers-at-0200-cst',
                           'clear-unclaimed-waivers-at-0215-cst', 'clear-unclaimed-waivers-at-0230-cst', 'waiver-cycle'] loop
    if exists (select 1 from cron.job where jobname = j) then
      perform cron.unschedule(j);
    end if;
  end loop;
  perform cron.schedule('waiver-cycle', '*/10 * * * *', 'select public.run_waiver_cycle();');
end $$;
