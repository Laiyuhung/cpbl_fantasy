-- 還原 20270170_rating_history_skill_columns.sql：把 rating_apply_replay 還原成 20270169 的版本（不帶 lsi_multiplier、anchor_pull），再刪掉歷史表的兩欄。
-- 先還原函式、再刪欄位（順序不能反過來，否則函式內的 insert 會因找不到欄位而失敗）。
-- 刪欄位會丟掉這兩欄的資料；歷史表是「可由對戰重放出來的衍生資料」，網站端下一次結算會整批重寫。
-- 還原後網站若仍是 PR 4b-2 的版本，讀取歷史時會因找不到這兩欄而失敗；請一併把網站程式還原到 #494 的版本，或先把 rating_enabled 關掉。
create or replace function public.rating_apply_replay(
  p_expected_count bigint,
  p_expected_max_id bigint,
  p_from_date date,
  p_history jsonb,
  p_upsert jsonb,
  p_remove jsonb
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count bigint;
  v_max bigint;
  v_deleted integer := 0;
  v_inserted integer := 0;
  v_upserted integer := 0;
  v_removed integer := 0;
begin
  if not pg_try_advisory_xact_lock(hashtext('rating-settle')::bigint) then
    return jsonb_build_object('status', 'busy');
  end if;

  select count(*), coalesce(max(id), 0) into v_count, v_max from public.manager_rating_history;
  if v_count <> p_expected_count or v_max <> p_expected_max_id then
    return jsonb_build_object('status', 'stale');
  end if;

  if p_from_date is not null then
    if exists (
      select 1 from jsonb_to_recordset(coalesce(p_history, '[]'::jsonb)) as x(batch_date date) where x.batch_date < p_from_date
    ) then
      raise exception 'rating_apply_replay：歷史列的結算日早於起始日 %', p_from_date;
    end if;

    delete from public.manager_rating_history where batch_date >= p_from_date;
    get diagnostics v_deleted = row_count;

    insert into public.manager_rating_history (
      matchup_id, manager_id, opponent_id, league_id, week_number, batch_date, rating_before, rating_after, games_before,
      expected, score, k, delta, playoff, scoring_type, result, fingerprint
    )
    select x.matchup_id, x.manager_id, x.opponent_id, x.league_id, x.week_number, x.batch_date, x.rating_before, x.rating_after, x.games_before,
           x.expected, x.score, x.k, x.delta, coalesce(x.playoff, false), x.scoring_type, x.result, x.fingerprint
    from jsonb_to_recordset(coalesce(p_history, '[]'::jsonb)) as x(
      matchup_id uuid, manager_id uuid, opponent_id uuid, league_id uuid, week_number integer, batch_date date,
      rating_before double precision, rating_after double precision, games_before integer,
      expected double precision, score double precision, k double precision, delta double precision,
      playoff boolean, scoring_type text, result text, fingerprint text
    );
    get diagnostics v_inserted = row_count;
  end if;

  insert into public.manager_ratings (manager_id, rating, games, last_batch_date, updated_at)
  select x.manager_id, x.rating, x.games, x.last_batch_date, now()
  from jsonb_to_recordset(coalesce(p_upsert, '[]'::jsonb)) as x(manager_id uuid, rating double precision, games integer, last_batch_date date)
  on conflict (manager_id) do update
    set rating = excluded.rating, games = excluded.games, last_batch_date = excluded.last_batch_date, updated_at = now();
  get diagnostics v_upserted = row_count;

  delete from public.manager_ratings
  where manager_id in (select (e.value)::uuid from jsonb_array_elements_text(coalesce(p_remove, '[]'::jsonb)) as e(value));
  get diagnostics v_removed = row_count;

  return jsonb_build_object('status', 'applied', 'deleted', v_deleted, 'inserted', v_inserted, 'upserted', v_upserted, 'removed', v_removed);
end;
$$;
revoke all on function public.rating_apply_replay(bigint, bigint, date, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.rating_apply_replay(bigint, bigint, date, jsonb, jsonb, jsonb) to service_role;
-- 函式註解也還原成 20270169 的版本（20270170 把它改成提到 PR 4b；還原後不應再出現）
comment on function public.rating_apply_replay(bigint, bigint, date, jsonb, jsonb, jsonb) is '玩家戰績分整批重寫：同一個交易內刪除歷史、寫回、更新、移除，並用 advisory lock 與讀取指紋避免交錯（#491）';

alter table public.manager_rating_history
  drop column if exists lsi_multiplier,
  drop column if exists anchor_pull;

delete from public.schema_migrations where version = '20270170_rating_history_skill_columns';

notify pgrst, 'reload schema';
