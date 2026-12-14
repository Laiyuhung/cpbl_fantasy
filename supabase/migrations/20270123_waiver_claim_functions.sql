-- #111：Waiver 申請的「優先序新增」「重新排序」「取消並重編號」改成原子操作。
--
-- 舊做法（waiver_claims route）：
--   新增＝先查目前最大優先序再 +1（兩個同時送出會拿到相同順序）；
--   重排＝每一筆各自 update（陣列長度沒有上限，中途失敗順序會亂）；
--   取消＝刪除後逐筆重編號（錯誤被忽略）。
-- 新做法：三個函式各自在一個交易裡完成，並對「同一位經理人」上交易鎖，同一人的操作會排隊。
--
-- 只新增函式；可重複執行。呼叫端（route）之後再改用 .rpc，在那之前行為完全不變。
-- 回傳 jsonb：{ ok: true, ... } 或 { ok: false, error: '中文訊息', status: 400|404|409 }

-- 新增：優先序 = 同一位經理人、同一個聯盟、同一個解凍日裡目前最大的 +1
create or replace function public.add_waiver_claim(
  p_league_id uuid, p_manager_id uuid, p_player_id uuid, p_drop_player_id uuid, p_off_waiver date
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_next int;
  v_row waiver_claims;
begin
  perform pg_advisory_xact_lock(hashtextextended('waiver_claims:' || p_league_id::text || ':' || p_manager_id::text, 0));

  select coalesce(max(personal_priority), 0) + 1 into v_next
  from waiver_claims
  where league_id = p_league_id and manager_id = p_manager_id
    and off_waiver is not distinct from p_off_waiver;

  begin
    insert into waiver_claims (league_id, manager_id, player_id, drop_player_id, off_waiver, personal_priority)
    values (p_league_id, p_manager_id, p_player_id, p_drop_player_id, p_off_waiver, v_next)
    returning * into v_row;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'status', 400,
      'error', '你已經對這位球員送出過完全相同的 Waiver 申請。請更換要 Drop 的球員，或先取消現有的待處理 Waiver 申請。');
  end;

  return jsonb_build_object('ok', true, 'claim', to_jsonb(v_row));
end;
$$;

-- 重新排序：依陣列順序把待處理申請的優先序改成 1..N；陣列最多 100 筆，而且每一筆都必須是這位經理人的待處理申請
create or replace function public.reorder_waiver_claims(p_manager_id uuid, p_claim_ids uuid[])
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_n int := coalesce(array_length(p_claim_ids, 1), 0);
  v_ok int;
begin
  if v_n = 0 then
    return jsonb_build_object('ok', true, 'updated', 0);
  end if;
  if v_n > 100 then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '一次最多排序 100 筆申請');
  end if;
  if (select count(distinct x) from unnest(p_claim_ids) x) <> v_n then
    return jsonb_build_object('ok', false, 'status', 400, 'error', '申請編號重複');
  end if;

  perform pg_advisory_xact_lock(hashtextextended('waiver_manager:' || p_manager_id::text, 0));

  select count(*) into v_ok from waiver_claims
  where id = any(p_claim_ids) and manager_id = p_manager_id and status = 'pending';
  if v_ok <> v_n then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到部分申請，或它們已經處理完畢');
  end if;

  update waiver_claims w
  set personal_priority = o.ord
  from unnest(p_claim_ids) with ordinality as o(id, ord)
  where w.id = o.id and w.manager_id = p_manager_id and w.status = 'pending'
    and w.personal_priority is distinct from o.ord::int;

  return jsonb_build_object('ok', true, 'updated', v_n);
end;
$$;

-- 取消一筆申請，並把同一個解凍日剩下的待處理申請重編成 1..N（刪除與重編號在同一個交易）
create or replace function public.remove_waiver_claim(p_manager_id uuid, p_claim_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claim waiver_claims;
begin
  perform pg_advisory_xact_lock(hashtextextended('waiver_manager:' || p_manager_id::text, 0));

  delete from waiver_claims
  where id = p_claim_id and manager_id = p_manager_id
  returning * into v_claim;
  if not found then
    return jsonb_build_object('ok', false, 'status', 404, 'error', '找不到這筆申請，或你沒有權限');
  end if;

  update waiver_claims w
  set personal_priority = r.rn
  from (
    select id, row_number() over (order by personal_priority nulls last, created_at, id)::int as rn
    from waiver_claims
    where league_id = v_claim.league_id and manager_id = p_manager_id and status = 'pending'
      and off_waiver is not distinct from v_claim.off_waiver
  ) r
  where w.id = r.id and w.personal_priority is distinct from r.rn;

  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.add_waiver_claim(uuid, uuid, uuid, uuid, date) from public, anon, authenticated;
revoke all on function public.reorder_waiver_claims(uuid, uuid[]) from public, anon, authenticated;
revoke all on function public.remove_waiver_claim(uuid, uuid) from public, anon, authenticated;
grant execute on function public.add_waiver_claim(uuid, uuid, uuid, uuid, date) to service_role;
grant execute on function public.reorder_waiver_claims(uuid, uuid[]) to service_role;
grant execute on function public.remove_waiver_claim(uuid, uuid) to service_role;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270123_waiver_claim_functions') on conflict do nothing;
