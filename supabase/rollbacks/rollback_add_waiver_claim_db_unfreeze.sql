-- 還原 20270132_add_waiver_claim_db_unfreeze.sql：改回 20270123 的版本（解凍日直接採用呼叫端傳來的值）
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

delete from public.schema_migrations where version = '20270132_add_waiver_claim_db_unfreeze';
