-- #237：選秀佇列重排改成一個 SQL 函式（原本 PUT 逐筆 update，佇列 50 位就 50 個循序請求）。可重複執行。還原：rollback_reorder_draft_queue.sql
-- 依 p_queue_ids 的順序重排成 1..n；只動這位經理人在這個聯盟的列；陣列裡沒有列到的列（例如已被選走、前端看不到的舊列）排在後面、維持原本相對順序。
-- 重複的 id 只算第一次；不屬於這位經理人的 id 會被忽略。回傳實際更新的列數。

create or replace function public.reorder_draft_queue(p_league_id uuid, p_manager_id uuid, p_queue_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_n integer;
begin
  if coalesce(array_length(p_queue_ids, 1), 0) > 500 then
    raise exception '佇列項目太多（最多 500 筆）';
  end if;

  with listed as (
    select q as queue_id, min(ord) as ord
    from unnest(coalesce(p_queue_ids, '{}'::uuid[])) with ordinality as t(q, ord)
    group by q
  ),
  ranked as (
    select dq.queue_id,
           row_number() over (order by (l.ord is null), l.ord, dq.rank_order, dq.queue_id)::int as rn
    from public.draft_queues dq
    left join listed l on l.queue_id = dq.queue_id
    where dq.league_id = p_league_id and dq.manager_id = p_manager_id
  )
  update public.draft_queues d
     set rank_order = r.rn
    from ranked r
   where d.queue_id = r.queue_id
     and d.rank_order is distinct from r.rn;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

revoke all on function public.reorder_draft_queue(uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.reorder_draft_queue(uuid, uuid, uuid[]) to service_role;

insert into public.schema_migrations (version) values ('20270145_reorder_draft_queue') on conflict do nothing;
notify pgrst, 'reload schema';
