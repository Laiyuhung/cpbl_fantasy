-- 邀請通知不受「聯盟管理」開關與靜音聯盟影響：被邀請的人一定收得到邀請與再提醒。
--   · 辨識方式：通知的 dedupe_key 以 'invite:'（邀請）或 'invite-remind:'（再提醒）開頭。
--   · 管理員的「全部通知」總開關仍然有效（那是整站緊急關閉）；推播的個人總開關／沒訂閱裝置也仍然有效。
--   · 其他種類的通知照舊遵守個別開關與靜音。
-- 可重複執行。還原：rollback_invite_force_notify.sql
create or replace function public.notify_one(p_manager uuid, p_league uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- NOTIFY_MASTER_SWITCH：管理員關閉所有通知時不產生任何通知
  if not coalesce((select value_bool from public.system_settings where key = 'notifications_enabled'), true) then return; end if;
  if p_manager is null then return; end if;
  -- INVITE_FORCE：邀請與再提醒不看個別開關與靜音
  if not (p_dedupe like 'invite:%' or p_dedupe like 'invite-remind:%') then
    if not public.notify_pref_allows(p_manager, p_league, p_kind) then return; end if;
  end if;
  insert into public.notifications (manager_id, league_id, kind, title, body, link, dedupe_key)
  values (p_manager, p_league, p_kind, p_title, p_body, p_link, p_dedupe)
  on conflict do nothing;
end $$;
