-- 意見反映：玩家送出「主旨＋內容」，網站管理員在後台回覆。
--   · 玩家每人每天（台灣時間）最多 5 則：由 BEFORE INSERT 觸發器強制（含同時送出的情況），超過就丟 feedback_daily_limit
--   · 玩家送出 → 通知所有網站管理員（admin 資料表）；管理員回覆（或修改回覆）→ 通知該玩家
--     通知走 20270103 的通知系統（站內通知＋推播，種類 system；通知總開關關閉時不產生）
--   · 觸發器內的通知錯誤一律吞掉，不影響送出／回覆本身
-- 可重複執行。還原：rollback_feedback.sql

create table if not exists public.feedback_tickets (
  id          uuid primary key default gen_random_uuid(),
  manager_id  uuid not null references public.managers(manager_id) on delete cascade,
  subject     text not null check (char_length(btrim(subject)) between 1 and 80),
  body        text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at  timestamptz not null default now(),
  reply       text check (reply is null or char_length(btrim(reply)) between 1 and 2000),
  replied_at  timestamptz,
  replied_by  uuid references public.managers(manager_id) on delete set null
);
create index if not exists feedback_tickets_manager_created on public.feedback_tickets (manager_id, created_at desc);
create index if not exists feedback_tickets_created on public.feedback_tickets (created_at desc);
create index if not exists feedback_tickets_unanswered on public.feedback_tickets (created_at desc) where reply is null;

alter table public.feedback_tickets enable row level security;
revoke all on public.feedback_tickets from anon, authenticated;
grant all on public.feedback_tickets to service_role;

-- 每人每天最多 5 則（台灣時間的一天）
create or replace function public.trg_feedback_daily_limit()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_start timestamptz := date_trunc('day', now() at time zone 'Asia/Taipei') at time zone 'Asia/Taipei';
begin
  perform pg_advisory_xact_lock(hashtextextended('feedback:' || new.manager_id::text, 0));
  if (select count(*) from public.feedback_tickets where manager_id = new.manager_id and created_at >= v_start) >= 5 then
    raise exception 'feedback_daily_limit' using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists feedback_daily_limit on public.feedback_tickets;
create trigger feedback_daily_limit before insert on public.feedback_tickets
  for each row execute function public.trg_feedback_daily_limit();

-- 送出 → 通知所有管理員
create or replace function public.trg_notify_feedback_new()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare a record; v_name text;
begin
  begin
    select coalesce(nullif(btrim(name), ''), '某位玩家') into v_name from public.managers where manager_id = new.manager_id;
    for a in select manager_id from public.admin loop
      perform public.notify_one(a.manager_id, null, 'system',
        '新的意見反映：' || left(new.subject, 60),
        coalesce(v_name, '某位玩家') || '：' || left(regexp_replace(new.body, '\s+', ' ', 'g'), 100),
        '/admin/feedback', 'feedback-new:' || new.id::text);
    end loop;
  exception when others then null;
  end;
  return new;
end $$;

drop trigger if exists notify_feedback_new on public.feedback_tickets;
create trigger notify_feedback_new after insert on public.feedback_tickets
  for each row execute function public.trg_notify_feedback_new();

-- 回覆（或改回覆）→ 通知該玩家；同一則同一個回覆時間只通知一次
create or replace function public.trg_notify_feedback_reply()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  begin
    if new.reply is null or btrim(new.reply) = '' then return new; end if;
    if new.reply is not distinct from old.reply then return new; end if;
    perform public.notify_one(new.manager_id, null, 'system',
      '管理員回覆了你的意見反映：' || left(new.subject, 60),
      left(regexp_replace(new.reply, '\s+', ' ', 'g'), 120),
      '/feedback', 'feedback-reply:' || new.id::text || ':' || extract(epoch from coalesce(new.replied_at, now()))::text);
  exception when others then null;
  end;
  return new;
end $$;

drop trigger if exists notify_feedback_reply on public.feedback_tickets;
create trigger notify_feedback_reply after update of reply on public.feedback_tickets
  for each row execute function public.trg_notify_feedback_reply();
