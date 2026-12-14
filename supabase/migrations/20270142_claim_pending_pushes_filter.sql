-- 推播認領只認領「真的要推播」的通知，並讓有時效的通知排在公告前面（#234）
-- 舊做法：不看收件人有沒有訂閱、先進先出，一則公告替每位使用者各產生一筆通知，會塞住每分鐘最多 200 筆的認領，
--         交易、選秀「輪到你」這類有時效的推播要等好幾分鐘。
-- 新做法：
--   1) 先把「收件人沒有推播訂閱、或已關閉推播（notification_prefs.push_enabled = false）」的未推播通知直接標成已處理
--      （它們本來就不會被推播；push.js 對這種收件人也是跳過）。
--   2) 只在「有訂閱且沒關推播」的通知裡認領；排序改成 (kind = 'system'), created_at，公告類（system）排在有時效的通知之後。
-- 回傳欄位與簽章不變，push.js 不用改。可重複執行。還原：rollbacks/rollback_claim_pending_pushes_filter.sql（回到 20270124 的版本）。

create or replace function public.claim_pending_pushes(p_limit int default 200)
returns table (id uuid, manager_id uuid, kind text, title text, body text, link text)
language plpgsql
security definer
set search_path = public
as $$
begin
  update notifications n
     set pushed_at = now()
   where n.pushed_at is null and n.created_at >= now() - interval '1 day'
     and (not exists (select 1 from push_subscriptions s where s.manager_id = n.manager_id)
          or exists (select 1 from notification_prefs p where p.manager_id = n.manager_id and p.push_enabled = false));

  return query
  update notifications n
     set pushed_at = now()
   where n.id in (
     select x.id from notifications x
      where x.pushed_at is null and x.created_at >= now() - interval '1 day'
      order by (x.kind = 'system'), x.created_at asc
      limit greatest(1, least(coalesce(p_limit, 200), 500))
      for update skip locked
   )
  returning n.id, n.manager_id, n.kind, n.title, n.body, n.link;
end;
$$;

revoke all on function public.claim_pending_pushes(int) from public, anon, authenticated;
grant execute on function public.claim_pending_pushes(int) to service_role;

insert into public.schema_migrations (version) values ('20270142_claim_pending_pushes_filter') on conflict do nothing;
