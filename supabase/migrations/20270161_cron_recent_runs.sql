-- 排程健康頁「最近執行紀錄」：讓後台可以看單一排程最近幾次的執行結果（開始／結束時間、成功或失敗、訊息）。
--
-- cron.job_run_details 在 cron schema，PostgREST 不會對外開放，所以用一支 security definer 函式取出，
-- 只給 service_role（網站伺服器）執行；anon／一般登入者不能呼叫。
--   · 只回傳指定排程名稱的資料，筆數上限 50（預設 20），訊息截 300 字。
--   · 執行紀錄只保留 3 天（purge-cron-run-history），更舊的看不到。
-- 只新增一支函式，不動任何資料表；可重複執行。還原：rollback_cron_recent_runs.sql。

create or replace function public.cron_recent_runs(p_jobname text, p_limit int default 20)
returns table (
  run_id bigint,
  start_time timestamptz,
  end_time timestamptz,
  status text,
  duration_ms int,
  return_message text
)
language sql
stable
security definer
set search_path = public, cron, pg_temp
as $$
  select
    d.runid,
    d.start_time,
    d.end_time,
    d.status,
    (extract(epoch from (d.end_time - d.start_time)) * 1000)::int,
    left(d.return_message, 300)
  from cron.job j
  join cron.job_run_details d on d.jobid = j.jobid
  where j.jobname = p_jobname
  order by d.start_time desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50)
$$;

revoke all on function public.cron_recent_runs(text, int) from public, anon, authenticated;
grant execute on function public.cron_recent_runs(text, int) to service_role;

comment on function public.cron_recent_runs(text, int) is '單一排程最近幾次的執行紀錄（pg_cron，保留 3 天），給後台排程健康頁用';

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270161_cron_recent_runs') on conflict do nothing;
