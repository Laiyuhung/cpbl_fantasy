-- #126 / #127：保留排程函式的業務結果，避免 {ok:false} 被 pg_cron 誤判為成功。
-- 目前有此種回傳契約的排程是 matchup-rollover；其他排程仍依 pg_cron 狀態判斷。

create table if not exists public.cron_business_runs (
  id bigint generated always as identity primary key,
  jobname text not null,
  ran_at timestamptz not null default clock_timestamp(),
  ok boolean,
  error text
);
create index if not exists cron_business_runs_job_time on public.cron_business_runs (jobname, ran_at desc);
alter table public.cron_business_runs enable row level security;
revoke all on public.cron_business_runs from public, anon, authenticated;
grant select on public.cron_business_runs to service_role;

create or replace function public.run_matchup_refresh_logged()
returns jsonb
language plpgsql
as $$
declare
  v_result jsonb;
  v_ok boolean;
begin
  v_result := public.run_matchup_refresh();
  v_ok := coalesce((v_result ->> 'ok')::boolean, false);
  insert into public.cron_business_runs (jobname, ok, error)
  values ('matchup-rollover', v_ok, case when v_ok then null else left((v_result -> 'errors')::text, 300) end);
  return v_result;
end;
$$;
revoke all on function public.run_matchup_refresh_logged() from public, anon, authenticated;

-- 排程名稱不變；只讓它呼叫會保留結果的包裝函式。
do $$
begin
  if exists (select 1 from cron.job where jobname = 'matchup-rollover') then
    insert into public.cron_business_runs (jobname, ran_at, ok)
    select 'matchup-rollover', max(d.end_time), null
    from cron.job j join cron.job_run_details d on d.jobid = j.jobid
    where j.jobname = 'matchup-rollover' and d.status = 'succeeded'
    having max(d.end_time) is not null;
    perform cron.unschedule('matchup-rollover');
  end if;
  perform cron.schedule('matchup-rollover', '2 16 * * *', 'select public.run_matchup_refresh_logged();');
end $$;

create or replace view public.cron_health as
select
  j.jobid,
  j.jobname,
  j.schedule,
  j.active,
  lr.start_time as last_run_at,
  lr.status as last_status,
  left(lr.return_message, 300) as last_message,
  case when j.jobname = 'matchup-rollover'
    then coalesce(bs.last_success_at, legacy_success.last_success_at) else ls.last_success_at end as last_success_at,
  round(extract(epoch from (now() - (case when j.jobname = 'matchup-rollover'
    then coalesce(bs.last_success_at, legacy_success.last_success_at) else ls.last_success_at end))) / 60)::int as minutes_since_success,
  coalesce(s.runs_24h, 0) as runs_24h,
  coalesce(s.failed_24h, 0) + coalesce(bf.failed_24h, 0) as failed_24h,
  br.ran_at as business_last_run_at,
  br.ok as business_last_ok,
  br.error as business_last_error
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
) s on true
left join lateral (
  select b.ran_at, b.ok, b.error
  from public.cron_business_runs b where b.jobname = j.jobname and b.ok is not null
  order by b.ran_at desc limit 1
) br on true
left join lateral (
  select max(b.ran_at) as last_success_at
  from public.cron_business_runs b where b.jobname = j.jobname and b.ok
) bs on true
-- 第一筆業務紀錄若失敗，保留切換 wrapper 前的最後一次成功時間。
-- 排除 wrapper 開始後 pg_cron 記為 succeeded、實際卻回傳 ok:false 的執行。
left join lateral (
  select max(b.ran_at) as last_success_at
  from public.cron_business_runs b where b.jobname = j.jobname and b.ok is null
) legacy_success on true
left join lateral (
  select count(*)::int as failed_24h
  from public.cron_business_runs b
  where b.jobname = j.jobname and not b.ok and b.ran_at >= now() - interval '24 hours'
) bf on true;

revoke all on public.cron_health from public, anon, authenticated;
grant select on public.cron_health to service_role;

insert into public.schema_migrations (version) values ('20270152_cron_business_health') on conflict do nothing;
