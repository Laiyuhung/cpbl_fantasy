-- 公告發佈時一併發站內通知＋推播給所有使用者（用 20270103 的通知系統，種類 system）。
--   · 觸發時機：新增一則「已發佈（is_active = true）」的公告，或把草稿改成已發佈。
--   · 修改已發佈公告的文字不會重發；同一則公告每人只會有一則通知（dedupe_key = announce:<公告編號>），草稿→發佈→草稿→發佈也不會重複。
--   · 通知總開關關閉時 notify_one 不產生通知（公告本身照常發佈）。
--   · 觸發器內任何錯誤都會被吞掉，不影響公告本身。連結到 /announcements。
-- 可重複執行。還原：rollback_announcement_notify.sql

create or replace function public.trg_notify_announcement()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  m record;
begin
  begin
    if new.is_active is not true then return new; end if;
    if tg_op = 'UPDATE' and old.is_active is true then return new; end if;
    for m in select manager_id from public.managers loop
      perform public.notify_one(m.manager_id, null, 'system',
        '公告：' || left(new.title, 80),
        left(regexp_replace(coalesce(new.content, ''), '\s+', ' ', 'g'), 120),
        '/announcements', 'announce:' || new.id::text);
    end loop;
  exception when others then null;
  end;
  return new;
end $$;

drop trigger if exists notify_announcement on public.announcements;
create trigger notify_announcement after insert or update on public.announcements
  for each row execute function public.trg_notify_announcement();
