-- 還原 20270142：回到 20270124 的 claim_pending_pushes（不看訂閱、先進先出）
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
delete from public.schema_migrations where version = '20270142_claim_pending_pushes_filter';
