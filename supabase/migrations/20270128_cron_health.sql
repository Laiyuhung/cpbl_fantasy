-- #126：排程健康檢查——一眼看出哪個排程壞了。
--
-- cron_health：每個 pg_cron 排程一列
--   · last_run_at／last_status／last_message：最近一次執行的結果（pg_cron 記錄）
--   · last_success_at：最近一次成功的時間
--   · runs_24h／failed_24h：最近 24 小時的執行與失敗次數
--   · minutes_since_success：距離上次成功幾分鐘（可拿來和 schedule 比，判斷「很久沒成功」）
-- http_health：pg_net 回打網站（呼叫 /api/cron/*）最近 1 小時的回應統計——status_code >= 400 或逾時就是排程在敲網站但網站出錯。
--
-- 限制（請知道）：
--   · pg_cron 只知道「SQL 有沒有丟例外」。若包裝函式自己 catch 例外再回傳 {ok:false}（例如 run_matchup_refresh），
--     這裡會顯示成功。要抓這種情況，包裝函式需要另外把結果寫進資料表（這份 migration 沒做）。
--   · 執行紀錄只保留 3 天（purge-cron-run-history 排程），所以 24 小時內的統計是完整的，更久的看不到。
--   · net._http_response 由 pg_net 自己清理（很短），http_health 看到的是「最近還留著的」。
--
-- 只新增兩個 view，不動任何資料表；可重複執行。只有 service_role（網站伺服器）能讀，anon／一般登入者不行。

create or replace view public.cron_health as
select
  j.jobid,
  j.jobname,
  j.schedule,
  j.active,
  lr.start_time                      as last_run_at,
  lr.status                          as last_status,
  left(lr.return_message, 300)       as last_message,
  ls.last_success_at,
  round(extract(epoch from (now() - ls.last_success_at)) / 60)::int as minutes_since_success,
  coalesce(s.runs_24h, 0)            as runs_24h,
  coalesce(s.failed_24h, 0)          as failed_24h
from cron.job j
left join lateral (
  select d.start_time, d.status, d.return_message
  from cron.job_run_details d where d.jobid = j.jobid
  order by d.start_time desc limit 1
) lr on true
left join lateral (
  select max(d.end_time) as last_success_at
  from cron.job_run_details d where d.jobid = j.jobid and d.status = 'succeeded'
) ls on true
left join lateral (
  select count(*)::int as runs_24h, count(*) filter (where d.status = 'failed')::int as failed_24h
  from cron.job_run_details d where d.jobid = j.jobid and d.start_time >= now() - interval '24 hours'
) s on true;

create or replace view public.http_health as
select
  count(*)::int                                                        as responses_1h,
  count(*) filter (where status_code >= 400)::int                      as http_errors_1h,
  count(*) filter (where timed_out)::int                               as timeouts_1h,
  max(created) filter (where status_code >= 400 or timed_out)          as last_error_at
from net._http_response
where created >= now() - interval '1 hour';

revoke all on public.cron_health from public, anon, authenticated;
revoke all on public.http_health from public, anon, authenticated;
grant select on public.cron_health to service_role;
grant select on public.http_health to service_role;

comment on view public.cron_health is '排程健康：每個 pg_cron 排程的最近執行、最近成功、24 小時失敗數（見 20270128_cron_health.sql 的限制說明）';
comment on view public.http_health is 'pg_net 回打網站的最近 1 小時回應統計';

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270128_cron_health') on conflict do nothing;
