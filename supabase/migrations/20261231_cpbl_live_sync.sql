-- 中職「比賽中即時同步」：設定、執行紀錄、每分鐘心跳排程。可重複執行。還原：rollback_cpbl_live_sync.sql
--
-- 運作方式：pg_cron 每分鐘呼叫 cpbl_live_tick()，它先在資料庫裡做便宜的判斷（開關、斷路器、現在有沒有比賽在窗口內），
--   有才用 pg_net 叫網站的 /api/cron/cpbl-ingest?mode=live。網站再依每場比賽的階段決定這一分鐘誰該抓：
--     賽前 pre_minutes 分鐘起：每 pre_interval_min 分鐘一次；開賽後：每 live_interval_min 分鐘一次；
--     比賽結束後：每 post_interval_min 分鐘一次，持續 post_minutes 分鐘。
--   預設「關閉」（enabled = false）：到後台 /admin/live-sync 打開。Scrape.do 是付費額度，沒打開不會扣任何 credits。
-- 前提：20261204、20261205 已執行過（Vault 裡已有 cpbl_app_url、cpbl_cron_secret）；網站已部署。

create table if not exists public.cpbl_live_config (
  id                    integer primary key default 1 check (id = 1),
  enabled               boolean not null default false,
  pre_minutes           integer not null default 40  check (pre_minutes between 0 and 180),
  pre_interval_min      integer not null default 5   check (pre_interval_min between 1 and 60),
  live_interval_min     integer not null default 3   check (live_interval_min between 1 and 60),
  post_interval_min     integer not null default 5   check (post_interval_min between 1 and 60),
  post_minutes          integer not null default 30  check (post_minutes between 0 and 240),
  include_minor         boolean not null default false,   -- 二軍：true＝開賽 3 小時後起每 30 分鐘抓到結束為止（不做賽前與賽中輪詢）
  max_games_per_run     integer not null default 6   check (max_games_per_run between 1 and 20),
  monthly_credit_cap    integer not null default 175000 check (monthly_credit_cap >= 0),  -- 本月（台灣時間）累計用量上限
  min_remaining_credits integer not null default 5000 check (min_remaining_credits >= 0), -- Scrape.do 帳戶剩餘低於這個就停
  updated_at            timestamptz not null default now(),
  updated_by            uuid references public.managers(manager_id) on delete set null
);
insert into public.cpbl_live_config (id) values (1) on conflict (id) do nothing;

create table if not exists public.cpbl_live_runs (
  id          bigserial primary key,
  ran_at      timestamptz not null default now(),
  trigger     text not null default 'cron',     -- cron／manual
  status      text not null,                    -- ok／idle／disabled／paused／capped／low_credits／locked／error／blocked
  message     text,
  due         integer not null default 0,       -- 這一輪該抓幾場
  processed   integer not null default 0,
  finished    integer not null default 0,       -- 其中這輪剛結束的
  errors      integer not null default 0,
  credits     integer not null default 0,       -- 這一輪扣的 Scrape.do credits
  remaining   integer,                          -- Scrape.do 回報的帳戶剩餘
  duration_ms integer,
  detail      jsonb
);
create index if not exists cpbl_live_runs_ran_at_idx on public.cpbl_live_runs (ran_at desc);

alter table public.cpbl_live_config enable row level security;
alter table public.cpbl_live_runs enable row level security;
revoke all on public.cpbl_live_config from anon, authenticated;
revoke all on public.cpbl_live_runs from anon, authenticated;
grant all on public.cpbl_live_config to service_role;
grant all on public.cpbl_live_runs to service_role;
grant usage, select on sequence public.cpbl_live_runs_id_seq to service_role;

-- 每分鐘心跳：判斷要不要叫網站。判斷放在資料庫，沒有比賽的時段完全不會呼叫網站。
create or replace function public.cpbl_live_tick()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  c public.cpbl_live_config%rowtype;
  v_blocked timestamptz;
  v_has boolean;
  v_url text;
  v_secret text;
  v_req bigint;
begin
  select * into c from public.cpbl_live_config where id = 1;
  if not found or not c.enabled then return '關閉中'; end if;

  select blocked_until into v_blocked from public.cpbl_scrape_state where key = 'box';
  if v_blocked is not null and v_blocked > now() then return '官網擋住中，暫停到 ' || v_blocked::text; end if;

  -- 現在是否有比賽落在窗口內：開賽前 pre_minutes 到開賽後 9 小時（涵蓋比賽＋賽後 post_minutes）
  select exists (
    select 1 from public.cpbl_schedule s
    where s.time is not null and not coalesce(s.is_postponed, false) and coalesce(s.remark, '') <> 'SIM_SEASON'
      and s.time - make_interval(mins => c.pre_minutes) <= now()
      and s.time + interval '9 hours' >= now()
  ) into v_has;
  if not v_has then return '目前沒有比賽在窗口內'; end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'cpbl_app_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cpbl_cron_secret';
  if v_url is null or v_secret is null then raise exception '找不到 Vault 設定 cpbl_app_url／cpbl_cron_secret（先執行 20261205 第 1 步）'; end if;

  select net.http_get(
    url := v_url || '/api/cron/cpbl-ingest?mode=live',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 60000
  ) into v_req;
  return '已送出請求 #' || v_req;
end $$;
revoke all on function public.cpbl_live_tick() from public, anon, authenticated;

select cron.unschedule('cpbl-live-tick') where exists (select 1 from cron.job where jobname = 'cpbl-live-tick');
select cron.schedule('cpbl-live-tick', '* * * * *', $$select public.cpbl_live_tick()$$);

-- 執行紀錄只留 45 天（每天清一次）
select cron.unschedule('cpbl-live-runs-purge') where exists (select 1 from cron.job where jobname = 'cpbl-live-runs-purge');
select cron.schedule('cpbl-live-runs-purge', '40 19 * * *', $$delete from public.cpbl_live_runs where ran_at < now() - interval '45 days'$$);

notify pgrst, 'reload schema';
