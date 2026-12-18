-- #387：一般 Web Push 在交易提交後盡快發送（保留每分鐘排程備援）。可重複執行。還原：rollbacks/rollback_push_instant_wake.sql
--
-- 做法：在 notifications 上掛「語句層級」的 AFTER INSERT 觸發器，需要推播時用 pg_net 的 net.http_get 喚起 /api/cron/notify-push（與每分鐘排程打同一個端點）。
--   · 提交後才送出：pg_net 的請求是先寫進 net.http_request_queue（和這個交易同一個交易），由背景 worker 在「提交之後」才送；
--     交易回滾，佇列裡的那一列跟著消失 → 回滾的通知不會被推播，也不會有喚起請求。
--   · 不拖慢業務：觸發器只做一次 insert（進佇列），不等網站回應；一般的喚起失敗（Vault 沒設定、pg_net 異常等 `when others` 接得到的例外）都吞掉，不讓業務交易失敗；使用者取消查詢（query_canceled）與 assert_failure 不在 `when others` 範圍內，會照常往外傳（那本來就是要中止整個交易）。
--   · 合併喚起：語句層級（notify_many 一批只喚起一次）＋ 交易層級去重（同一個交易不管插入幾次通知，只喚起一次；用交易內的設定值 cpbl.push_wake 記）。
--   · 只在「真的需要推播」時喚起：新通知尚未推播、收件人有訂閱、沒有關閉推播。總開關關閉時 notify_one／notify_many 本來就不會產生通知。
--   · 停用：system_settings 的 push_instant_enabled 設成 false（沒有這一列＝開啟）；回到只有每分鐘排程。完全移除見還原檔。
--   · 不取代每分鐘排程 notify_push_tick()：喚起請求失敗（網站暫時掛掉、被限流）時，通知還沒被認領（pushed_at 為空），下一分鐘的排程會處理。
--     注意區分另一種情境：已被 claim_pending_pushes 認領（pushed_at 已填）之後程序中斷、也沒釋回，不會被補送（最多送一次，見 docs/NOTIFICATIONS.md）。

create or replace function public.notify_push_wake()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_url text; v_secret text;
begin
  begin
    -- 同一個交易已經喚起過了（交易內多次插入通知）→ 不再喚起；之後才插入的通知也會被這次喚起的 flush 撈到（flush 在提交之後才跑）
    if coalesce(current_setting('cpbl.push_wake', true), '') = '1' then return null; end if;
    -- 停用開關
    if not coalesce((select value_bool from system_settings where key = 'push_instant_enabled'), true) then return null; end if;
    -- 這批新通知裡有沒有「要推播」的：尚未推播、收件人有訂閱、沒關推播
    if not exists (
      select 1 from new_rows n
       where n.pushed_at is null
         and exists (select 1 from push_subscriptions s where s.manager_id = n.manager_id)
         and not exists (select 1 from notification_prefs p where p.manager_id = n.manager_id and p.push_enabled = false)
    ) then return null; end if;

    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'cpbl_app_url';
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cpbl_cron_secret';
    if v_url is null or v_secret is null then return null; end if;

    perform set_config('cpbl.push_wake', '1', true);
    perform net.http_get(
      url := v_url || '/api/cron/notify-push',
      headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
      timeout_milliseconds := 30000
    );
  exception when others then
    -- 喚起失敗不能影響業務交易；通知還沒被認領，每分鐘排程會接手
    return null;
  end;
  return null;
end $$;

revoke all on function public.notify_push_wake() from public, anon, authenticated;

drop trigger if exists trg_notify_push_wake on public.notifications;
create trigger trg_notify_push_wake
  after insert on public.notifications
  referencing new table as new_rows
  for each statement execute function public.notify_push_wake();

insert into public.schema_migrations (version) values ('20270160_push_instant_wake') on conflict do nothing;
notify pgrst, 'reload schema';
