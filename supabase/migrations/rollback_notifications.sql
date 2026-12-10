-- 還原 20270103_notifications.sql：移除觸發器、函式、排程與三張資料表（通知與推播訂閱會一併刪除）。
select cron.unschedule('notify-push') where exists (select 1 from cron.job where jobname = 'notify-push');
select cron.unschedule('notifications-purge') where exists (select 1 from cron.job where jobname = 'notifications-purge');
drop trigger if exists notify_transaction on public.transactions;
drop trigger if exists notify_trade on public.pending_trade;
drop trigger if exists notify_waiver on public.waiver_claims;
do $$ begin
  if to_regclass('public.league_join_requests') is not null then
    execute 'drop trigger if exists notify_join_request on public.league_join_requests';
  end if;
end $$;
drop function if exists public.trg_notify_transaction();
drop function if exists public.trg_notify_trade();
drop function if exists public.trg_notify_waiver();
drop function if exists public.trg_notify_join_request();
drop function if exists public.notify_push_tick();
drop function if exists public.notify_league_members(uuid, uuid, text, text, text, text, text);
drop function if exists public.notify_one(uuid, uuid, text, text, text, text, text);
drop function if exists public.notify_pref_allows(uuid, uuid, text);
drop function if exists public.notify_nick(uuid, uuid);
drop function if exists public.notify_players(uuid[]);
drop function if exists public.notify_league_name(uuid);
drop table if exists public.push_subscriptions;
drop table if exists public.notification_prefs;
drop table if exists public.notifications;
notify pgrst, 'reload schema';
