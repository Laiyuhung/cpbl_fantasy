-- #511 手動登錄選秀：登錄期限提醒改成「期限前 7 天起每天提醒」（維護者 2026-12-31 決定）。可重複執行。
-- 還原：supabase/rollbacks/rollback_offline_draft_reminders_daily.sql（還原成 20270181 的版本：期限前 3 天、前 1 天、當天）
-- 前置：必須先套用 20270181_offline_draft_reminders.sql（函式與排程 offline-draft-reminders 已存在，這支只替換函式本體，不動排程）。
--
-- 改了什麼（只有 offline_draft_run_reminders 一支函式；簽章不變）：
--   · 期限前 7 天、6 天、5 天、4 天、3 天、2 天：每天一則「登錄期限還有 N 天」（事件 d-7 … d-2，去重鍵 …:d-N:<台灣日期>）。
--   · 期限前 1 天、期限當天、逾期第 2／4／6 天、硬停止前 1 天與當天：與 20270181 完全相同。
--   · 一天只發一種的優先順序不變：硬停止當天 > 硬停止前 1 天 > 期限當天 > 前 1 天 > 前 7～2 天 > 逾期（硬停止之後不發）。
--   · 對象、通知種類、連結、不自動刪草稿也不自動送出：都不變。已經送出的聯盟不會被提醒。
--   · 沒有設定期限就沒有 d-N 事件（與以前相同）。
--   · 去重鍵改成 offline-remind:<聯盟>:<事件>:<台灣日期>（拿掉 draft_id）：同一聯盟、同一管理員、同一事件、同一天只會有一則，
--     不會因為當天「開始登錄、放棄草稿、重新建立草稿」而改變（以前的鍵含 draft_id 或 none，同一天開始草稿後重跑會多發一則；#556 審查）。
--     部署當天的相容：若同一天已經用舊格式（offline-remind:<聯盟>:<draft_id 或 none>:<事件>:<日期>）發過，就不再發（用 like 比對舊格式）。
--   · 硬停止（開始計分日前 1 天起不能送出）之後不再發任何提醒，包含逾期提醒（以前逾期第 2／4／6 天可能落在硬停止之後，
--     內容卻寫「過了期限仍可登錄」，與事實相反）；只有硬停止當天發一則「已不能送出」。
--     開始計分日無法判讀（資料庫 offline_draft_submit 也會拒絕送出）時同樣不發提醒，請網站管理員處理。
-- 只在資料庫內完成，不呼叫網站；推播由 notify_one 依各人的通知設定決定。

do $$
begin
  if not exists (select 1 from public.schema_migrations where version = '20270181_offline_draft_reminders') then
    raise exception '請先套用 20270181_offline_draft_reminders.sql';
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
  v_parts text[];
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
    -- 嚴格解析：格式對但日期不存在（2027.2.30、2027.13.1、2030.0.0）用 make_date 會丟錯，只在這一個聯盟內接住並當成無法判讀，
    -- 不讓一個壞資料使整批提醒回滾（to_date 對 2027.2.30 會丟錯、對 2030.0.0 會默默進位成別的日期；#556 複審）
    if r.start_scoring_on ~ '^\d{4}\.\d{1,2}\.\d{1,2}$' then
      begin
        v_parts := regexp_split_to_array(r.start_scoring_on, '\.');
        v_start := make_date(v_parts[1]::int, v_parts[2]::int, v_parts[3]::int);
      exception when others then
        v_start := null;
      end;
    end if;
    v_stop := case when v_start is null then null else v_start - 1 end;
    v_action := case when r.draft_id is null then '請開始登錄選秀結果' else '請完成並送出選秀結果' end;

    -- 開始計分日無法判讀、或已過硬停止當天：不能再送出，不發「請送出」「仍可登錄」這類提醒
    if v_stop is null or v_today > v_stop then continue; end if;

    -- 一天只發一種，優先順序：硬停止當天 > 硬停止前 1 天 > 期限當天 > 前 1 天 > 前 7～2 天 > 逾期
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
    elsif v_deadline is not null and v_today >= v_deadline - 7 and v_today < v_deadline - 1 then
      -- 期限前 7 天起每天一則（前 1 天在上面單獨處理，文字是「明天」）：d-7、d-6、…、d-2
      v_event := 'd-' || (v_deadline - v_today)::text;
      v_title := '「' || coalesce(r.league_name, '聯盟') || '」登錄期限還有 ' || (v_deadline - v_today) || ' 天';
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
      -- 部署當天的相容：同一天已經用舊格式（含 draft_id 或 none）發過就不再發
      if exists (
        select 1 from notifications n
        where n.manager_id = v_admin.manager_id
          and n.dedupe_key like 'offline-remind:' || r.league_id || ':%:' || v_event || ':' || v_today
      ) then
        continue;
      end if;
      perform public.notify_one(
        v_admin.manager_id, r.league_id, 'draft', v_title, v_body,
        '/league/' || r.league_id || '/draft',
        'offline-remind:' || r.league_id || ':' || v_event || ':' || v_today
      );
      v_sent := v_sent + 1;
    end loop;
  end loop;
  return v_sent;
end;
$$;

revoke all on function public.offline_draft_run_reminders() from public, anon, authenticated;
grant execute on function public.offline_draft_run_reminders() to service_role;
comment on function public.offline_draft_run_reminders() is '手動登錄選秀的期限提醒（#503、#511）：期限前 7 天起每天提醒；排程 offline-draft-reminders 每天台灣 09:00 呼叫';

insert into public.schema_migrations (version) values ('20270184_offline_draft_reminders_daily') on conflict do nothing;
