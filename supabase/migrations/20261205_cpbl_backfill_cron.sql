-- 補歷史：每 10 分鐘讓網站去官網抓 1 場「還沒登錄的歷史比賽」，全部補完會自動停止。即刻開始。
--
-- 做法：Supabase 的 pg_cron 每 10 分鐘執行 cpbl_backfill_tick()，它用 pg_net 呼叫網站的
--       GET /api/cron/cpbl-ingest?mode=backfill&limit=1，由網站去官網抓一場、整理後存進 cpbl_game_boxscores。
--       （官網的抓取要先拿 token 再要資料、還要整理格式，沒辦法純用 SQL 做，所以 SQL 只負責「定時叫網站去抓」。）
--
-- 前提（缺一個就不會成功）：
--   1. 已執行 20261204_cpbl_game_boxscores.sql
--   2. 新版網站（含 /api/cron/cpbl-ingest 的 mode=backfill）已部署，網址能從外面連得到
--   3. 網站（Vercel）新增環境變數 CPBL_INGEST_SECRET（自己產生一串長隨機字串；不要用 CRON_SECRET，那個是原本就有的別的用途），值跟下面 v_secret 一樣，設完要重新部署
--   4. Supabase 已啟用 pg_cron、pg_net、supabase_vault（你的專案都已啟用；沒有的話到 Database → Extensions 打開）
--
-- 使用：把下面「★」兩個值換成你的，整份貼進 Supabase SQL Editor 執行（可重複執行）。
--
-- 注意：
--   · 抓取是在「網站伺服器」上做的，官網看到的是 Vercel 的 IP。官網會擋 IP；如果擋了，網站會記下暫停時間
--     （cpbl_scrape_state），這個排程在暫停期間不會再呼叫，等解除後自動繼續。如果 Vercel 一直被擋，
--     改用 scripts/cpbl-ingest.mjs 在沒被擋的電腦補（見 CHECKLIST.md）。
--   · 每 10 分鐘 1 場，2026 年約 628 場要 4～5 天。想加快就把下面的 '*/10 * * * *' 改成 '*/5 * * * *'（官網門檻很低，不建議更快）。
--   · 單場一直抓不到（例如官網沒有）的比賽，網站會先跳過 6 小時再重試，不會卡住整個進度；
--     這種比賽會讓「還剩幾場」一直大於 0，所以排程不會自動停止，可以用最下面的指令手動停止。

-- ── 1. 網站網址與密碼：放進 Vault（加密儲存，不寫在函式裡） ─────────────────────
do $$
declare
  v_app_url text := 'https://cpblfantasy.vercel.app';        -- ★ 你的網站網址（結尾不要加 /）
  v_secret  text := '請貼上 CPBL_INGEST_SECRET 的值';       -- ★ 跟網站環境變數 CPBL_INGEST_SECRET 一樣的值
  v_id uuid;
begin
  if v_secret like '請貼上%' then raise exception '請先把 v_secret 換成網站的 CPBL_INGEST_SECRET'; end if;

  select id into v_id from vault.secrets where name = 'cpbl_app_url';
  if v_id is null then perform vault.create_secret(v_app_url, 'cpbl_app_url', '中職補歷史：網站網址');
  else perform vault.update_secret(v_id, v_app_url); end if;

  select id into v_id from vault.secrets where name = 'cpbl_cron_secret';
  if v_id is null then perform vault.create_secret(v_secret, 'cpbl_cron_secret', '中職補歷史：呼叫網站排程網址用的密碼');
  else perform vault.update_secret(v_id, v_secret); end if;
end $$;

-- ── 2. 每次排程做的事 ───────────────────────────────────────────────────────
create or replace function public.cpbl_backfill_tick()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_missing integer;
  v_blocked timestamptz;
  v_url text;
  v_secret text;
  v_req bigint;
begin
  -- 還有幾場沒補：賽程表有比分、不是延賽，而且資料庫還沒有「已結束」的紀錄（跟網站的判斷一樣）
  select count(*) into v_missing
  from (
    select distinct extract(year from s.date)::int as season,
           case when s.stage = 'spring_training' then 'G' when s.major_game is false then 'D' else 'A' end as kind_code,
           s.game_no
    from (
      select date, game_no, stage, major_game, is_postponed, away_team_score, home_team_score from public.cpbl_schedule_2026
      union all
      select date, game_no, stage, major_game, is_postponed, away_team_score, home_team_score from public.cpbl_schedule
    ) s
    where not s.is_postponed and s.away_team_score is not null and s.home_team_score is not null
  ) p
  where not exists (
    select 1 from public.cpbl_game_boxscores b
    where b.season = p.season and b.kind_code = p.kind_code and b.game_no = p.game_no and b.finished
  );

  if v_missing = 0 then
    perform cron.unschedule('cpbl-backfill-one');   -- 全部補完，自動停止
    return '全部補完，已停止排程';
  end if;

  -- 官網擋住期間（斷路器）不要再打
  select blocked_until into v_blocked from public.cpbl_scrape_state where key = 'box';
  if v_blocked is not null and v_blocked > now() then
    return '官網暫時擋住，暫停到 ' || v_blocked::text || '（還剩 ' || v_missing || ' 場）';
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'cpbl_app_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cpbl_cron_secret';
  if v_url is null or v_secret is null then raise exception '找不到 Vault 設定 cpbl_app_url／cpbl_cron_secret，請先執行第 1 步'; end if;

  -- 請網站補 1 場（非同步送出；結果看 net._http_response）。等待上限 60 秒＝網站在 Vercel 的單次執行上限（vercel.json 設 60 秒）
  select net.http_get(
    url := v_url || '/api/cron/cpbl-ingest?mode=backfill&limit=1',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 60000
  ) into v_req;

  return '已送出請求 #' || v_req || '（還剩 ' || v_missing || ' 場）';
end $$;

revoke all on function public.cpbl_backfill_tick() from public, anon, authenticated;

-- ── 3. 排程：每 10 分鐘一次；先拿掉舊的同名排程再建立，所以可以重複執行 ───────────────
select cron.unschedule('cpbl-backfill-one') where exists (select 1 from cron.job where jobname = 'cpbl-backfill-one');
select cron.schedule('cpbl-backfill-one', '*/10 * * * *', $$select public.cpbl_backfill_tick()$$);

-- ── 4. 即刻開始：先手動跑第一次（之後每 10 分鐘自動跑） ────────────────────────────
select public.cpbl_backfill_tick();

-- ════════════════════════════════════════════════════════════════
-- 之後常用的指令（需要時自己複製來跑，不用跟著上面一起執行）
-- ════════════════════════════════════════════════════════════════
-- 進度：已補幾場（已結束）／資料庫共有幾場
--   select count(*) filter (where finished) as 已補, count(*) as 資料庫共有, max(fetched_at) as 最近一次 from public.cpbl_game_boxscores;
-- 排程有沒有在跑、最近執行結果
--   select jobid, jobname, schedule, active from cron.job where jobname = 'cpbl-backfill-one';
--   select start_time, status, return_message from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'cpbl-backfill-one') order by start_time desc limit 10;
-- 網站的回應（每次呼叫的結果；status_code 200 才是成功，content 是網站回的 JSON）
--   select id, status_code, left(content::text, 300) as content, created from net._http_response order by created desc limit 5;
-- 抓不到的比賽與原因
--   select season, kind_code, game_no, last_error, last_error_at from public.cpbl_game_boxscores where last_error is not null and not finished order by last_error_at desc;
-- 官網有沒有把我們擋住（blocked_until 在未來＝暫停中）
--   select * from public.cpbl_scrape_state;
-- 手動停止／改頻率
--   select cron.unschedule('cpbl-backfill-one');
--   select cron.alter_job((select jobid from cron.job where jobname = 'cpbl-backfill-one'), schedule := '*/15 * * * *');
--
-- （選用）比賽進行中的即時更新：每 5 分鐘叫網站抓「今天已開打、還沒結束」的比賽。要用再取消註解執行：
--   create or replace function public.cpbl_ingest_today_tick() returns bigint language plpgsql security definer set search_path = public, pg_temp as $f$
--   declare v_url text; v_secret text; v_req bigint; v_blocked timestamptz;
--   begin
--     select blocked_until into v_blocked from public.cpbl_scrape_state where key = 'box';
--     if v_blocked is not null and v_blocked > now() then return null; end if;
--     select decrypted_secret into v_url from vault.decrypted_secrets where name = 'cpbl_app_url';
--     select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cpbl_cron_secret';
--     select net.http_get(url := v_url || '/api/cron/cpbl-ingest', headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret), timeout_milliseconds := 60000) into v_req;
--     return v_req;
--   end $f$;
--   revoke all on function public.cpbl_ingest_today_tick() from public, anon, authenticated;
--   select cron.schedule('cpbl-ingest-today', '*/5 * * * *', $$select public.cpbl_ingest_today_tick()$$);
