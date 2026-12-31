-- #503／#511 手動登錄選秀 P6：登錄期限的提醒排程。可重複執行。
-- 設計：docs/design/offline-draft.md 2.9、2.10（決定 5.2：軟期限＋提醒＋硬停止）。
-- 還原：supabase/rollbacks/rollback_offline_draft_reminders.sql
-- 前置：必須先套用 20270180_offline_draft_functions.sql。
--
-- offline_draft_run_reminders()：每天台灣 09:00（UTC 01:00，排程 offline-draft-reminders）跑一次。
--   對象：選秀方式是手動登錄、狀態 pre-draft、還沒送出（沒有草稿列，或草稿列 state = 'draft'）的聯盟。
--   通知：管理員與共同管理員（draft 種類；notify_one 會照各人的通知設定），去重鍵
--     offline-remind:<聯盟>:<draft_id 或 none>:<事件>:<台灣日期>，同一天重跑不會重複通知。
--   事件（台灣日期）：
--     d-3／d-1／d0   登錄期限前 3 天、前 1 天、當天（沒有設定期限就沒有這三種）
--     overdue        期限過後第 2、4、6 天（最多 3 次）
--     hardstop-1     硬停止的前 1 天（硬停止＝開始計分日前 1 天起不能送出）
--     hardstop       硬停止當天（之後不能送出，請聯絡網站管理員；只發一次）
--   還沒開始登錄的聯盟也一樣提醒（內容是「請開始登錄」）。
--   不自動刪除草稿、不自動送出。
--   回傳這次嘗試發出的通知數（含被個人設定擋掉的）。
-- 只在資料庫內完成，不呼叫網站。

do $$
begin
  if not exists (select 1 from public.schema_migrations where version = '20270180_offline_draft_functions') then
    raise exception '請先套用 20270180_offline_draft_functions.sql';
  end if;
end $$;

create or replace function public.offline_draft_run_reminders()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_today date := (now() at time zone 'Asia/Taipei')::date;
  r record;
  v_deadline date;
  v_start date;
  v_stop date;
  v_event text;
  v_title text;
  v_body text;
  v_action text;
  v_admin record;
  v_sent int := 0;
begin
  for r in
    select s.league_id, s.league_name, s.manual_draft_deadline, s.start_scoring_on, d.draft_id
    from league_settings s
    join league_statuses ls on ls.league_id = s.league_id
    left join league_offline_drafts d on d.league_id = s.league_id
    where s.draft_type = 'Manual Entry'
      and ls.status = 'pre-draft'
      and (d.draft_id is null or d.state = 'draft')
    order by s.league_id
  loop
    v_deadline := case when r.manual_draft_deadline is null then null else (r.manual_draft_deadline at time zone 'Asia/Taipei')::date end;
    v_start := null;
    if r.start_scoring_on ~ '^\d{4}\.\d{1,2}\.\d{1,2}$' then
      v_start := to_date(r.start_scoring_on, 'YYYY.MM.DD');
    end if;
    v_stop := case when v_start is null then null else v_start - 1 end;
    v_action := case when r.draft_id is null then '請開始登錄選秀結果' else '請完成並送出選秀結果' end;

    -- 一天只發一種，優先順序：硬停止當天 > 硬停止前 1 天 > 期限當天 > 前 1 天 > 前 3 天 > 逾期
    v_event := null;
    if v_stop is not null and v_today = v_stop then
      v_event := 'hardstop';
      v_title := '「' || coalesce(r.league_name, '聯盟') || '」已不能送出選秀結果';
      v_body := '已經到了開始計分日的前 1 天，手動登錄不能再送出，請聯絡網站管理員處理';
    elsif v_stop is not null and v_today = v_stop - 1 then
      v_event := 'hardstop-1';
      v_title := '「' || coalesce(r.league_name, '聯盟') || '」明天起不能送出選秀結果';
      v_body := v_action || '：明天（開始計分日前 1 天）起就不能再送出';
    elsif v_deadline is not null and v_today = v_deadline then
      v_event := 'd0';
      v_title := '「' || coalesce(r.league_name, '聯盟') || '」今天是登錄期限';
      v_body := v_action || '（今天 23:59 截止）';
    elsif v_deadline is not null and v_today = v_deadline - 1 then
      v_event := 'd-1';
      v_title := '「' || coalesce(r.league_name, '聯盟') || '」登錄期限是明天';
      v_body := v_action || '（明天 23:59 截止）';
    elsif v_deadline is not null and v_today = v_deadline - 3 then
      v_event := 'd-3';
      v_title := '「' || coalesce(r.league_name, '聯盟') || '」登錄期限還有 3 天';
      v_body := v_action || '（' || to_char(v_deadline, 'FMMM/FMDD') || ' 23:59 截止）';
    elsif v_deadline is not null and v_today > v_deadline and (v_today - v_deadline) in (2, 4, 6) then
      v_event := 'overdue';
      v_title := '「' || coalesce(r.league_name, '聯盟') || '」已超過登錄期限';
      v_body := v_action || '（期限是 ' || to_char(v_deadline, 'FMMM/FMDD') || '，過了期限仍可登錄）';
    end if;
    if v_event is null then continue; end if;

    for v_admin in
      select manager_id from league_members
      where league_id = r.league_id and role in ('Commissioner', 'Co-Commissioner')
      order by manager_id
    loop
      perform public.notify_one(
        v_admin.manager_id, r.league_id, 'draft', v_title, v_body,
        '/league/' || r.league_id || '/draft',
        'offline-remind:' || r.league_id || ':' || coalesce(r.draft_id::text, 'none') || ':' || v_event || ':' || v_today
      );
      v_sent := v_sent + 1;
    end loop;
  end loop;
  return v_sent;
end;
$$;

revoke all on function public.offline_draft_run_reminders() from public, anon, authenticated;
grant execute on function public.offline_draft_run_reminders() to service_role;
comment on function public.offline_draft_run_reminders() is '手動登錄選秀的期限提醒（#503）；排程 offline-draft-reminders 每天台灣 09:00 呼叫';

-- 排程：每天台灣 09:00（UTC 01:00）
do $$
begin
  if exists (select 1 from cron.job where jobname = 'offline-draft-reminders') then
    perform cron.unschedule('offline-draft-reminders');
  end if;
  perform cron.schedule('offline-draft-reminders', '0 1 * * *', 'select public.offline_draft_run_reminders();');
end $$;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270181_offline_draft_reminders') on conflict do nothing;
