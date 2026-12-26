-- #417：定期清掉「註冊後一直沒驗證 email」的帳號。
--
-- 規則（維護者 2026-12-27 決定）：保留 30 天，到期後刪除帳號，不寄提醒信。
-- 只刪「同時符合」以下條件的帳號：
--   · email 未驗證（email_verified = false）
--   · 建立超過 30 天，而且最近 30 天內沒有重寄過驗證信（last_verification_email_sent_at）
--   · 沒有任何參照它的資料：參照 managers 的外鍵由資料庫目錄動態列出（以後新增的外鍵也會自動擋下），
--     再加上幾個沒有外鍵但記了 manager_id 的表（公告、改期時段、歷史封存）。
--     唯一例外是 notifications、notification_prefs：註冊時系統自動建立的歡迎通知與偏好，刪帳號時一起清掉。
--   → 有聯盟成員資格、邀請、額度紀錄、交易、選秀、後台管理員身分等任何關聯的帳號一律跳過，不會靠 CASCADE 連帶刪除。
--
-- 函式 purge_unverified_accounts(p_days, p_dry_run, p_limit)：
--   · p_dry_run = true 只回報筆數，不刪、不寫紀錄；先用它預覽。
--   · 每次最多刪 p_limit 筆（預設 500、上限 1000），p_days 不得小於 7（避免誤把全部帳號當成過期）。
--   · 結果寫進 cron_business_runs（ok／error；筆數寫在新增的 detail 欄），出錯時 ok = false，後台排程健康頁會顯示失敗。
--   · 只有 postgres（pg_cron、SQL Editor）能執行；anon／authenticated 不行。
-- 排程 purge-unverified-accounts：每天 UTC 19:55（台灣 03:55），接在其他清理排程（03:20–03:50）之後。
--
-- 可重複執行。還原：supabase/rollbacks/rollback_purge_unverified_accounts.sql。

alter table public.cron_business_runs add column if not exists detail text;

create or replace function public.purge_unverified_accounts(
  p_days int default 30,
  p_dry_run boolean default false,
  p_limit int default 500
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_cutoff timestamptz;
  v_limit int := least(greatest(coalesce(p_limit, 500), 1), 1000);
  v_conds text := '';
  v_fk record;
  v_extra record;
  v_expired int;
  v_eligible int;
  v_ids uuid[];
  v_deleted int := 0;
  v_result jsonb;
begin
  if p_days is null or p_days < 7 then
    raise exception 'p_days 不得小於 7（收到 %）', p_days;
  end if;
  v_cutoff := now() - make_interval(days => p_days);

  -- 參照 managers 的外鍵（notifications、notification_prefs 除外）：有任何一筆資料就不刪。
  -- 多欄位外鍵無法安全地逐欄比對，遇到就中止，請維護者先處理。
  if exists (
    select 1 from pg_constraint c
    where c.contype = 'f' and c.confrelid = 'public.managers'::regclass and array_length(c.conkey, 1) <> 1
  ) then
    raise exception '有多欄位外鍵參照 managers，purge_unverified_accounts 需要更新';
  end if;
  for v_fk in
    select c.conrelid::regclass::text as tbl, a.attname::text as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f'
      and c.confrelid = 'public.managers'::regclass
      and c.conrelid not in ('public.notifications'::regclass, 'public.notification_prefs'::regclass)
    order by 1, 2
  loop
    v_conds := v_conds || format(' and not exists (select 1 from %s x where x.%I = m.manager_id)', v_fk.tbl, v_fk.col);
  end loop;

  -- 沒有外鍵、但記了 manager_id 的表（以文字比對，避免欄位型別差異）；表不存在就略過
  for v_extra in
    select * from (values
      ('announcements', 'created_by'),
      ('draft_reschedule_slots', 'created_by'),
      ('archived_league_standings', 'manager_id'),
      ('archived_season_rankings', 'manager_id'),
      ('archived_weekly_manager_stats', 'manager_id'),
      ('standings_rank_legacy', 'manager_id')
    ) as t(tbl, col)
  loop
    if to_regclass('public.' || v_extra.tbl) is not null then
      v_conds := v_conds || format(' and not exists (select 1 from public.%I x where x.%I::text = m.manager_id::text)', v_extra.tbl, v_extra.col);
    end if;
  end loop;

  begin
    execute format(
      'select count(*)::int from public.managers m
       where not m.email_verified and m.created_at < $1 and coalesce(m.last_verification_email_sent_at, m.created_at) < $1')
      into v_expired using v_cutoff;
    execute format(
      'select count(*)::int from public.managers m
       where not m.email_verified and m.created_at < $1 and coalesce(m.last_verification_email_sent_at, m.created_at) < $1 %s', v_conds)
      into v_eligible using v_cutoff;

    v_result := jsonb_build_object(
      'ok', true, 'dry_run', coalesce(p_dry_run, false), 'days', p_days,
      'expired_unverified', v_expired, 'eligible', v_eligible, 'skipped_with_references', v_expired - v_eligible);

    if coalesce(p_dry_run, false) then
      return v_result || jsonb_build_object('would_delete', least(v_eligible, v_limit));
    end if;

    execute format(
      'select coalesce(array_agg(s.manager_id), ''{}''::uuid[]) from (
         select m.manager_id from public.managers m
         where not m.email_verified and m.created_at < $1 and coalesce(m.last_verification_email_sent_at, m.created_at) < $1 %s
         order by m.created_at limit $2) s', v_conds)
      into v_ids using v_cutoff, v_limit;

    -- 刪除時再確認一次仍是未驗證（避免剛好在這個瞬間完成驗證）
    delete from public.managers where manager_id = any (v_ids) and not email_verified;
    get diagnostics v_deleted = row_count;

    v_result := v_result || jsonb_build_object('deleted', v_deleted);
    insert into public.cron_business_runs (jobname, ok, error, detail)
    values ('purge-unverified-accounts', true, null,
            format('刪除 %s 個；未驗證超過 %s 天 %s 個，其中 %s 個有關聯而跳過', v_deleted, p_days, v_expired, v_expired - v_eligible));
    return v_result;
  exception when others then
    -- 業務失敗寫進 cron_business_runs（後台排程健康頁顯示失敗），不讓 pg_cron 把它當成功
    insert into public.cron_business_runs (jobname, ok, error)
    values ('purge-unverified-accounts', false, left(sqlerrm, 300));
    return jsonb_build_object('ok', false, 'error', left(sqlerrm, 300));
  end;
end;
$$;

revoke all on function public.purge_unverified_accounts(int, boolean, int) from public, anon, authenticated;
comment on function public.purge_unverified_accounts(int, boolean, int) is '刪除未驗證 email 超過 N 天且沒有任何關聯的帳號（預設 30 天）；p_dry_run=true 只預覽。每日排程 purge-unverified-accounts 呼叫';

-- 排程名稱重複就先拿掉再建（可重複執行）
do $$
begin
  if exists (select 1 from cron.job where jobname = 'purge-unverified-accounts') then
    perform cron.unschedule('purge-unverified-accounts');
  end if;
  perform cron.schedule('purge-unverified-accounts', '55 19 * * *', 'select public.purge_unverified_accounts();');
end $$;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270163_purge_unverified_accounts') on conflict do nothing;
