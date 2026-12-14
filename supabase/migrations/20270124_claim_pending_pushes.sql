-- #108：推播先「認領」再送出，避免同一則通知送兩次。
--
-- 舊做法（push.js flushPendingPushes）：先 select 出還沒推播的通知、送出，送完才寫 pushed_at，而且沒有鎖。
--   每分鐘的排程若上一輪還沒跑完（或被中斷），下一輪會撈到同一批、再送一次。
-- 新做法：claim_pending_pushes(limit) 在一個交易裡「先把 pushed_at 填成現在」並回傳這批通知
--   （for update skip locked：兩輪同時跑時各拿到不同的列），送出動作在認領之後才做。
--
-- 取捨：改成「最多送一次」——認領之後若程序在送出前當掉，那一批不會重送（舊做法是可能送兩次）。
-- 只新增函式；可重複執行。呼叫端（push.js）之後再改用 .rpc，在那之前行為完全不變。

create or replace function public.claim_pending_pushes(p_limit int default 200)
returns table (id uuid, manager_id uuid, kind text, title text, body text, link text)
language sql
security definer
set search_path = public
as $$
  update notifications n
  set pushed_at = now()
  where n.id in (
    select x.id from notifications x
    where x.pushed_at is null and x.created_at >= now() - interval '1 day'
    order by x.created_at asc
    limit greatest(1, least(coalesce(p_limit, 200), 500))
    for update skip locked
  )
  returning n.id, n.manager_id, n.kind, n.title, n.body, n.link;
$$;

revoke all on function public.claim_pending_pushes(int) from public, anon, authenticated;
grant execute on function public.claim_pending_pushes(int) to service_role;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270124_claim_pending_pushes') on conflict do nothing;
