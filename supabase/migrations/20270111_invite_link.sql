-- 邀請通知的連結改成專屬邀請頁 /invite/<邀請編號>（只有被邀請的人打得開，接受／婉拒都在那裡）。
--   · 重新定義 trg_notify_invite 的「邀請」通知連結（原本是 /league/<id>/join，等同外部加入頁）。
--   · 已經發出去的邀請／提醒通知也一併改連結（只改連到 /league/<id>/join 的那些）。
--   · 做法：pg_get_functiondef 取出、只換連結那一行、再 execute；可重複執行。還原：rollback_invite_link.sql
do $$
declare
  d text;
begin
  select pg_get_functiondef(p.oid) into d from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'trg_notify_invite';
  if d is null then raise exception '找不到函式 trg_notify_invite（請先執行 20270107_league_renew.sql）'; end if;
  if d like '%''/invite/'' || new.id::text%' then
    raise notice 'trg_notify_invite 已經處理過，略過';
  else
    if position('v_link := ''/league/'' || new.league_id::text || ''/join'';' in d) = 0 then raise exception 'trg_notify_invite 格式和預期不同，請手動檢查'; end if;
    execute replace(d, 'v_link := ''/league/'' || new.league_id::text || ''/join'';', 'v_link := ''/invite/'' || new.id::text;');
    raise notice '已更新 trg_notify_invite';
  end if;
end $$;

update public.notifications
   set link = '/invite/' || case when dedupe_key like 'invite-remind:%' then split_part(dedupe_key, ':', 2) else substr(dedupe_key, 8) end
 where (dedupe_key like 'invite:%' or dedupe_key like 'invite-remind:%')
   and link like '/league/%/join';
