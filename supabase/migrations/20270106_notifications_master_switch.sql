-- 通知總開關：網站管理員可以一鍵關閉【所有人】的通知（站內通知與手機推播）。
--   · 旗標存在 system_settings 的 notifications_enabled（value_bool）；沒有這一列 = 開啟（預設）。
--   · 關閉時：notify_one() 不再產生任何新通知（交易、Waiver、球員異動、聯盟管理的觸發器都經過它）；notify_push_tick() 不再叫推播。
--   · 已經存在的通知不會被刪，使用者仍看得到；關閉期間發生的事不會補發通知。重新開啟後，1 天內還沒推播的舊通知會被推出去。
--   · 開關在後台 /admin/notifications。其他邏輯完全不動。
-- 做法：pg_get_functiondef 取出、只插入判斷、再 execute；可重複執行。還原：rollback_notifications_master_switch.sql

do $$
declare
  d text;
  nd text;
begin
  -- notify_one：最前面加判斷
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'notify_one';
  if d is null then raise exception '找不到函式 notify_one'; end if;
  if d like '%NOTIFY_MASTER_SWITCH%' then
    raise notice 'notify_one 已經處理過，略過';
  else
    if position('  if p_manager is null or not public.notify_pref_allows' in d) = 0 then raise exception 'notify_one 格式和預期不同，請手動檢查'; end if;
    nd := replace(d, '  if p_manager is null or not public.notify_pref_allows',
      E'  -- NOTIFY_MASTER_SWITCH：管理員關閉所有通知時不產生任何通知\n'
      || E'  if not coalesce((select value_bool from public.system_settings where key = ''notifications_enabled''), true) then return; end if;\n'
      || E'  if p_manager is null or not public.notify_pref_allows');
    execute nd;
    raise notice '已更新 notify_one';
  end if;

  -- notify_push_tick：最前面加判斷
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'notify_push_tick';
  if d is null then raise exception '找不到函式 notify_push_tick'; end if;
  if d like '%NOTIFY_MASTER_SWITCH%' then
    raise notice 'notify_push_tick 已經處理過，略過';
  else
    if position('  if not exists (' in d) = 0 then raise exception 'notify_push_tick 格式和預期不同，請手動檢查'; end if;
    nd := replace(d, '  if not exists (',
      E'  -- NOTIFY_MASTER_SWITCH：管理員關閉所有通知時不推播\n'
      || E'  if not coalesce((select value_bool from public.system_settings where key = ''notifications_enabled''), true) then return ''通知總開關已關閉''; end if;\n'
      || E'  if not exists (');
    execute nd;
    raise notice '已更新 notify_push_tick';
  end if;
end $$;

revoke all on function public.notify_push_tick() from public, anon, authenticated;
