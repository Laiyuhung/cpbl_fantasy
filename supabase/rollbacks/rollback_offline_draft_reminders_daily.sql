-- 還原 20270184_offline_draft_reminders_daily.sql：offline_draft_run_reminders 還原成 20270181 的版本（期限前 3 天、前 1 天、當天）。可重複執行。
-- 排程 offline-draft-reminders 不動；已經發出的通知保留。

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

delete from public.schema_migrations where version = '20270184_offline_draft_reminders_daily';
