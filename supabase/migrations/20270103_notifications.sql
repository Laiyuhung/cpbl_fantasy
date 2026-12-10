-- 通知系統（站內通知＋手機／電腦推播）。聯盟內的異動由資料庫觸發器自動產生通知，不用改任何 API。
-- 資料表：
--   notifications        每人一筆（收件人、聯盟、種類、標題、內文、連結、已讀時間、推播時間）
--   notification_prefs   每人的偏好（各種類開關、推播開關、靜音的聯盟）
--   push_subscriptions   每個裝置一筆推播訂閱（Web Push）
-- 種類（kind）：
--   trade    交易（有人向你提案、對方接受／拒絕／撤回、審核結果、交易成立、聯盟內其他人的交易成立）
--   waiver   我的 Waiver 申請結果（成功／失敗與原因）
--   move     聯盟內其他人的新增、釋出、Waiver 取得球員
--   league   聯盟管理（公開加入申請、審核結果）
-- 觸發器：transactions（ADD／DROP／WAIVER ADD／WAIVER DROP）、pending_trade（新增與狀態變更）、waiver_claims（狀態變更）、league_join_requests。
--   觸發器內任何錯誤都會被吞掉，不會影響原本的交易、Waiver 等流程。
-- 推播：每分鐘 notify_push_tick() 檢查有沒有「還沒推播、收件人有訂閱」的通知，有才呼叫 /api/cron/notify-push（用 Vault 的 cpbl_app_url／cpbl_cron_secret）。
-- 通知只留 60 天（每天清一次）。
-- 可重複執行；還原請執行 rollback_notifications.sql。

-- ── 1. 資料表 ───────────────────────────────────────────────────────
create table if not exists public.notifications (
  id          uuid primary key default gen_random_uuid(),
  manager_id  uuid not null references public.managers(manager_id) on delete cascade,
  league_id   uuid,
  kind        text not null check (kind in ('trade', 'waiver', 'move', 'league', 'system')),
  title       text not null,
  body        text,
  link        text,
  dedupe_key  text,
  created_at  timestamptz not null default now(),
  read_at     timestamptz,
  pushed_at   timestamptz
);
create index if not exists notifications_manager_created on public.notifications (manager_id, created_at desc);
create index if not exists notifications_unread on public.notifications (manager_id) where read_at is null;
create index if not exists notifications_unpushed on public.notifications (created_at) where pushed_at is null;
create unique index if not exists notifications_dedupe on public.notifications (manager_id, dedupe_key) where dedupe_key is not null;

create table if not exists public.notification_prefs (
  manager_id        uuid primary key references public.managers(manager_id) on delete cascade,
  trade             boolean not null default true,
  waiver            boolean not null default true,
  move              boolean not null default true,
  league            boolean not null default true,
  push_enabled      boolean not null default true,
  muted_league_ids  uuid[] not null default '{}',
  updated_at        timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  id          uuid primary key default gen_random_uuid(),
  manager_id  uuid not null references public.managers(manager_id) on delete cascade,
  endpoint    text not null unique,
  p256dh      text not null,
  auth        text not null,
  user_agent  text,
  created_at  timestamptz not null default now(),
  last_ok_at  timestamptz
);
create index if not exists push_subscriptions_manager on public.push_subscriptions (manager_id);

-- 依專案慣例：RLS 全開、不給 anon／authenticated 任何政策；只有伺服器（service role）能讀寫
alter table public.notifications enable row level security;
alter table public.notification_prefs enable row level security;
alter table public.push_subscriptions enable row level security;
revoke all on public.notifications, public.notification_prefs, public.push_subscriptions from anon, authenticated;
grant all on public.notifications, public.notification_prefs, public.push_subscriptions to service_role;

-- ── 2. 小工具 ───────────────────────────────────────────────────────
create or replace function public.notify_pref_allows(p_manager uuid, p_league uuid, p_kind text)
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce((
    select case p_kind when 'trade' then p.trade when 'waiver' then p.waiver when 'move' then p.move when 'league' then p.league else true end
           and not (p_league is not null and p_league = any(p.muted_league_ids))
    from public.notification_prefs p where p.manager_id = p_manager
  ), true);
$$;

create or replace function public.notify_one(p_manager uuid, p_league uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_manager is null or not public.notify_pref_allows(p_manager, p_league, p_kind) then return; end if;
  insert into public.notifications (manager_id, league_id, kind, title, body, link, dedupe_key)
  values (p_manager, p_league, p_kind, p_title, p_body, p_link, p_dedupe)
  on conflict do nothing;
end $$;

-- 通知聯盟所有成員（可排除一位，例如動作的人自己）
create or replace function public.notify_league_members(p_league uuid, p_except uuid, p_kind text, p_title text, p_body text, p_link text, p_dedupe text default null)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare m record;
begin
  for m in select manager_id from public.league_members where league_id = p_league and manager_id is distinct from p_except loop
    perform public.notify_one(m.manager_id, p_league, p_kind, p_title, p_body, p_link,
      case when p_dedupe is null then null else p_dedupe || ':' || m.manager_id::text end);
  end loop;
end $$;

create or replace function public.notify_nick(p_league uuid, p_manager uuid)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(
    (select nullif(btrim(nickname), '') from public.league_members where league_id = p_league and manager_id = p_manager),
    (select name from public.managers where manager_id = p_manager),
    '某位玩家');
$$;

create or replace function public.notify_players(p_ids uuid[])
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(string_agg(coalesce(p.name, '未知球員'), '、' order by p.name), '（無）')
  from public.player_list p where p.player_id = any(coalesce(p_ids, '{}'));
$$;

create or replace function public.notify_league_name(p_league uuid)
returns text
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce((select league_name from public.league_settings where league_id = p_league), '聯盟');
$$;

-- ── 3. 聯盟內的球員異動（transactions） ─────────────────────────────────
create or replace function public.trg_notify_transaction()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_nick text; v_player text; v_lg text; v_text text; v_link text;
begin
  begin
    if new.transaction_type not in ('ADD', 'DROP', 'WAIVER ADD', 'WAIVER DROP') or new.league_id is null then return new; end if;
    v_nick := public.notify_nick(new.league_id, new.manager_id);
    select coalesce(name, '未知球員') into v_player from public.player_list where player_id = new.player_id;
    v_player := coalesce(v_player, '未知球員');
    v_lg := public.notify_league_name(new.league_id);
    v_text := case new.transaction_type
      when 'ADD' then v_nick || ' 新增了 ' || v_player
      when 'DROP' then v_nick || ' 釋出了 ' || v_player
      when 'WAIVER ADD' then v_nick || ' 透過 Waiver 取得 ' || v_player
      else v_nick || ' 因 Waiver 釋出了 ' || v_player end;
    v_link := '/league/' || new.league_id::text;
    perform public.notify_league_members(new.league_id, new.manager_id, 'move', v_lg || '：球員異動', v_text, v_link,
      'tx:' || new.transaction_id::text);
  exception when others then null;
  end;
  return new;
end $$;

drop trigger if exists notify_transaction on public.transactions;
create trigger notify_transaction after insert on public.transactions
  for each row execute function public.trg_notify_transaction();

-- ── 4. 交易（pending_trade） ────────────────────────────────────────────
create or replace function public.trg_notify_trade()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lg text; v_init text; v_recv text; v_give text; v_get text; v_link text; v_k text; m record;
begin
  begin
    if new.league_id is null then return new; end if;
    if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
    v_lg := public.notify_league_name(new.league_id);
    v_init := public.notify_nick(new.league_id, new.initiator_manager_id);
    v_recv := public.notify_nick(new.league_id, new.recipient_manager_id);
    v_give := public.notify_players(new.initiator_player_ids);
    v_get := public.notify_players(new.recipient_player_ids);
    v_link := '/league/' || new.league_id::text || '/roster';
    v_k := 'trade:' || new.id::text || ':' || coalesce(new.status, '');

    if tg_op = 'INSERT' then
      if new.status = 'pending' then
        perform public.notify_one(new.recipient_manager_id, new.league_id, 'trade', v_lg || '：收到交易提案',
          v_init || ' 想用 ' || v_give || ' 換你的 ' || v_get, v_link, v_k || ':r');
      end if;
      return new;
    end if;

    if new.status = 'accepted' then
      perform public.notify_one(new.initiator_manager_id, new.league_id, 'trade', v_lg || '：對方接受了交易',
        v_recv || ' 接受了你的交易（' || v_give || ' ⇄ ' || v_get || '），等待審核期結束後生效', v_link, v_k || ':i');
    elsif new.status = 'rejected' then
      perform public.notify_one(new.initiator_manager_id, new.league_id, 'trade', v_lg || '：交易被拒絕',
        v_recv || ' 拒絕了你的交易（' || v_give || ' ⇄ ' || v_get || '）', v_link, v_k || ':i');
    elsif new.status = 'cancelled' then
      perform public.notify_one(new.recipient_manager_id, new.league_id, 'trade', v_lg || '：交易提案已撤回',
        v_init || ' 撤回了交易提案（' || v_give || ' ⇄ ' || v_get || '）', v_link, v_k || ':r');
    elsif new.status = 'vetoed' then
      perform public.notify_one(new.initiator_manager_id, new.league_id, 'trade', v_lg || '：交易被否決',
        '聯盟否決了這筆交易（' || v_give || ' ⇄ ' || v_get || '）', v_link, v_k || ':i');
      perform public.notify_one(new.recipient_manager_id, new.league_id, 'trade', v_lg || '：交易被否決',
        '聯盟否決了這筆交易（' || v_give || ' ⇄ ' || v_get || '）', v_link, v_k || ':r');
    elsif new.status like 'cancelled -%' or new.status like 'auto canceled%' then
      perform public.notify_one(new.initiator_manager_id, new.league_id, 'trade', v_lg || '：交易已自動取消',
        '交易（' || v_give || ' ⇄ ' || v_get || '）因' || case when new.status like '%roster limit%' then '陣容超過上限' else '已過交易截止日' end || '而取消', v_link, v_k || ':i');
      perform public.notify_one(new.recipient_manager_id, new.league_id, 'trade', v_lg || '：交易已自動取消',
        '交易（' || v_give || ' ⇄ ' || v_get || '）因' || case when new.status like '%roster limit%' then '陣容超過上限' else '已過交易截止日' end || '而取消', v_link, v_k || ':r');
    elsif new.status = 'processed' then
      perform public.notify_one(new.initiator_manager_id, new.league_id, 'trade', v_lg || '：交易成立',
        '你與 ' || v_recv || ' 的交易已完成：送出 ' || v_give || '，換得 ' || v_get, v_link, v_k || ':i');
      perform public.notify_one(new.recipient_manager_id, new.league_id, 'trade', v_lg || '：交易成立',
        '你與 ' || v_init || ' 的交易已完成：送出 ' || v_get || '，換得 ' || v_give, v_link, v_k || ':r');
      -- 其他成員（種類 move：不想收別人的異動就關掉這個）
      for m in select manager_id from public.league_members
                where league_id = new.league_id and manager_id not in (new.initiator_manager_id, new.recipient_manager_id) loop
        perform public.notify_one(m.manager_id, new.league_id, 'move', v_lg || '：交易成立',
          v_init || ' 與 ' || v_recv || ' 完成交易：' || v_give || ' ⇄ ' || v_get, '/league/' || new.league_id::text, v_k || ':o:' || m.manager_id::text);
      end loop;
    end if;
  exception when others then null;
  end;
  return new;
end $$;

drop trigger if exists notify_trade on public.pending_trade;
create trigger notify_trade after insert or update of status on public.pending_trade
  for each row execute function public.trg_notify_trade();

-- ── 5. 我的 Waiver 申請結果（waiver_claims） ────────────────────────────
create or replace function public.trg_notify_waiver()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lg text; v_player text; v_reason text; v_link text;
begin
  begin
    if new.status is null or new.status = 'pending' or new.status like 'Cancel%' then return new; end if;
    if tg_op = 'UPDATE' and new.status is not distinct from old.status then return new; end if;
    if not (new.status = 'Success' or new.status like 'Fail%') then return new; end if;
    v_lg := public.notify_league_name(new.league_id);
    select coalesce(name, '未知球員') into v_player from public.player_list where player_id = new.player_id;
    v_player := coalesce(v_player, '未知球員');
    v_link := '/league/' || new.league_id::text || '/roster';
    if new.status = 'Success' then
      perform public.notify_one(new.manager_id, new.league_id, 'waiver', v_lg || '：Waiver 申請成功', '你已透過 Waiver 取得 ' || v_player, v_link, 'wv:' || new.id::text || ':ok');
    else
      v_reason := case
        when new.status like '%Low Priority%' then '順位較低，球員被其他人取得'
        when new.status like '%Weekly Add Limit%' then '本週新增次數已達上限'
        when new.status like '%Roster Limit%' then '陣容人數會超過上限'
        when new.status like '%Player Not Owned%' then '要釋出的球員已不在你的陣容'
        when new.status like '%Locked in Trade%' then '球員正在交易中'
        when new.status like '%Major on NA%' then '要放進 NA 的球員目前在一軍'
        else '條件不符' end;
      perform public.notify_one(new.manager_id, new.league_id, 'waiver', v_lg || '：Waiver 申請未成功', v_player || '：' || v_reason, v_link, 'wv:' || new.id::text || ':fail');
    end if;
  exception when others then null;
  end;
  return new;
end $$;

drop trigger if exists notify_waiver on public.waiver_claims;
create trigger notify_waiver after insert or update of status on public.waiver_claims
  for each row execute function public.trg_notify_waiver();

-- ── 6. 公開加入申請（league_join_requests） ───────────────────────────────
do $$
begin
  if to_regclass('public.league_join_requests') is not null then
    execute $f$
      create or replace function public.trg_notify_join_request()
      returns trigger
      language plpgsql
      security definer
      set search_path = public, pg_temp
      as $b$
      declare v_lg text; v_name text; m record;
      begin
        begin
          v_lg := public.notify_league_name(new.league_id);
          if tg_op = 'INSERT' and new.status = 'pending' then
            select coalesce(name, '某位玩家') into v_name from public.managers where manager_id = new.manager_id;
            for m in select manager_id from public.league_members where league_id = new.league_id and role in ('Commissioner', 'Co-Commissioner') loop
              perform public.notify_one(m.manager_id, new.league_id, 'league', v_lg || '：有人申請加入', coalesce(v_name, '某位玩家') || ' 申請加入聯盟，請到聯盟首頁審核', '/league/' || new.league_id::text, 'jr:' || new.id::text || ':new:' || m.manager_id::text);
            end loop;
          elsif tg_op = 'UPDATE' and new.status is distinct from old.status and new.status in ('approved', 'rejected') then
            perform public.notify_one(new.manager_id, new.league_id, 'league', v_lg || case when new.status = 'approved' then '：加入申請已核准' else '：加入申請未通過' end,
              case when new.status = 'approved' then '歡迎加入！' else '管理員沒有通過你的加入申請' end,
              case when new.status = 'approved' then '/league/' || new.league_id::text else '/public_league' end, 'jr:' || new.id::text || ':' || new.status);
          end if;
        exception when others then null;
        end;
        return new;
      end $b$;
    $f$;
    execute 'drop trigger if exists notify_join_request on public.league_join_requests';
    execute 'create trigger notify_join_request after insert or update of status on public.league_join_requests for each row execute function public.trg_notify_join_request()';
  end if;
end $$;

-- ── 7. 推播：每分鐘檢查有沒有要推的通知 ───────────────────────────────────
create or replace function public.notify_push_tick()
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_url text; v_secret text; v_req bigint;
begin
  if not exists (
    select 1 from public.notifications n
    where n.pushed_at is null and n.created_at > now() - interval '1 day'
      and exists (select 1 from public.push_subscriptions s where s.manager_id = n.manager_id)
  ) then return '沒有要推播的通知'; end if;
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'cpbl_app_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'cpbl_cron_secret';
  if v_url is null or v_secret is null then raise exception '找不到 Vault 設定 cpbl_app_url／cpbl_cron_secret'; end if;
  select net.http_get(
    url := v_url || '/api/cron/notify-push',
    headers := jsonb_build_object('Authorization', 'Bearer ' || v_secret),
    timeout_milliseconds := 30000
  ) into v_req;
  return '已送出請求 #' || v_req;
end $$;
revoke all on function public.notify_push_tick() from public, anon, authenticated;

select cron.unschedule('notify-push') where exists (select 1 from cron.job where jobname = 'notify-push');
select cron.schedule('notify-push', '* * * * *', $$select public.notify_push_tick()$$);

select cron.unschedule('notifications-purge') where exists (select 1 from cron.job where jobname = 'notifications-purge');
select cron.schedule('notifications-purge', '50 19 * * *', $$delete from public.notifications where created_at < now() - interval '60 days'$$);

notify pgrst, 'reload schema';
