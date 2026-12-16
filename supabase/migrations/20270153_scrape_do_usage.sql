-- #117：Scrape.do 用量帳本。所有會打 Scrape.do 的入口（即時同步、升降登錄、排程抓今天／補歷史、
-- 後台手動抓取、數據登錄帶入官網、本機腳本）都寫一筆（含來源），本月用量改由資料庫加總。
-- 以前只有 cpbl_live_runs（即時同步與升降登錄）有 credits，補抓與後台匯入用掉的額度不算進本月上限。
--
-- 冪等：可以重複執行。只給 service_role 讀寫（anon／authenticated 一律看不到）。
-- 尚未在正式資料庫套用；程式在這支還沒執行前會退回舊算法（只加總 cpbl_live_runs），所以先部署程式也不會壞。
--
-- 部署順序：先執行這支、再部署程式。若程式比較晚上線，上線後「再執行一次這支」即可把中間舊程式寫進 cpbl_live_runs 的用量補進來
--（回填只拿「第一筆新程式寫的紀錄」之前的列，而且以 live_run_id 去重，不會重複計算）。

create table if not exists public.scrape_do_usage (
  id bigint generated always as identity primary key,
  used_at timestamptz not null default now(),
  source text not null,
  calls integer check (calls is null or calls >= 0),       -- 這次打了幾個 Scrape.do 請求（從 cpbl_live_runs 回填的舊紀錄不知道，為 null）
  credits integer not null default 0 check (credits >= 0),  -- 這次扣了多少 credits（Scrape.do 回應標頭 scrape.do-request-cost 加總）
  remaining integer,                                        -- 最後一個請求回報的帳戶剩餘（scrape.do-remaining-credits）
  live_run_id bigint unique,                                -- 從 cpbl_live_runs 回填的列：原本那一列的 id（去重用）
  detail jsonb
);
create index if not exists scrape_do_usage_used_at_idx on public.scrape_do_usage (used_at desc);

alter table public.scrape_do_usage enable row level security;
revoke all on public.scrape_do_usage from public, anon, authenticated;
grant select, insert on public.scrape_do_usage to service_role;

-- 回填：本月上限要把上線前已經用掉的算進去。cpbl_live_runs 只留 45 天，涵蓋本月。
insert into public.scrape_do_usage (used_at, source, calls, credits, remaining, live_run_id, detail)
select r.ran_at,
       case when r.message like '升降登錄：%' then 'trans' else 'live' end,
       null,
       greatest(coalesce(r.credits, 0), 0),
       r.remaining,
       r.id,
       jsonb_build_object('backfilled_from', 'cpbl_live_runs')
from public.cpbl_live_runs r
where (coalesce(r.credits, 0) > 0 or r.remaining is not null)
  and r.ran_at < coalesce((select min(u.used_at) from public.scrape_do_usage u where u.live_run_id is null), 'infinity'::timestamptz)
on conflict (live_run_id) do nothing;

-- 本月用量摘要（程式：scrapeDoUsage.js 的 loadScrapeDoUsage）。月初與今天的起點由程式用台灣時間算好傳進來。
create or replace function public.scrape_do_usage_summary(p_month_start timestamptz, p_day_start timestamptz)
returns jsonb
language sql
stable
set search_path = public
as $$
  with m as (
    select source, credits, used_at from public.scrape_do_usage where used_at >= p_month_start
  ), last_rem as (
    select remaining, used_at from public.scrape_do_usage where remaining is not null order by used_at desc, id desc limit 1
  )
  select jsonb_build_object(
    'month_credits', coalesce((select sum(credits) from m), 0),
    'today_credits', coalesce((select sum(credits) from m where used_at >= p_day_start), 0),
    'runs', (select count(*) from m),
    'active_days', (select count(distinct (used_at at time zone 'Asia/Taipei')::date) from m where credits > 0),
    'by_source', coalesce((select jsonb_object_agg(source, c) from (select source, sum(credits) as c from m group by source) s), '{}'::jsonb),
    'last_remaining', (select remaining from last_rem),
    'last_remaining_at', (select used_at from last_rem)
  );
$$;
revoke all on function public.scrape_do_usage_summary(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.scrape_do_usage_summary(timestamptz, timestamptz) to service_role;

-- 保留 400 天（看得到去年同期的用量），每天清一次。沒有 pg_cron 的環境（本機測試）略過。
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if exists (select 1 from cron.job where jobname = 'scrape-do-usage-purge') then
      perform cron.unschedule('scrape-do-usage-purge');
    end if;
    perform cron.schedule('scrape-do-usage-purge', '45 19 * * *', $cmd$delete from public.scrape_do_usage where used_at < now() - interval '400 days'$cmd$);
  end if;
end $$;

notify pgrst, 'reload schema';

insert into public.schema_migrations (version) values ('20270153_scrape_do_usage') on conflict do nothing;
