-- 修正：有「升降紀錄／季初登錄／開季一軍」的球員，後台刪除會失敗。
--   錯誤：insert or update on table "real_life_player_status" violates foreign key constraint "fk_rlps_player"
--   原因：這幾張表（real_life_transactions、season_start_registration、season_start_major）對 player_list 是「連帶刪除」，
--         球員被刪的瞬間，它們被連帶刪除的同時會觸發「重算球員狀態」的觸發器，去替「正在被刪的球員」重寫一列狀態 → 違反外鍵。
--   做法：delete_player_cascade 先（趁球員還在）把這三張表裡這位球員的紀錄刪掉，觸發器此時可以安全地改狀態列，
--         最後再刪球員（狀態列由資料庫連帶刪除）。其他部分和 20261127 相同。
-- 可重複執行。

create or replace function public.delete_player_cascade(p_player_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  n bigint;
  summary jsonb := '{}'::jsonb;
begin
  if not exists (select 1 from public.player_list where player_id = p_player_id) then
    raise exception 'player not found' using errcode = 'P0002';
  end if;

  -- 會連動改「球員真實狀態」的紀錄，要在球員還存在時先刪（順序：開季一軍、季初登錄會順手刪異動，最後清掉剩下的異動）
  delete from public.season_start_major where player_id = p_player_id;
  get diagnostics n = row_count;
  if n > 0 then summary := summary || jsonb_build_object('season_start_major.player_id', n); end if;
  delete from public.season_start_registration where player_id = p_player_id;
  get diagnostics n = row_count;
  if n > 0 then summary := summary || jsonb_build_object('season_start_registration.player_id', n); end if;
  delete from public.real_life_transactions where player_id = p_player_id;
  get diagnostics n = row_count;
  if n > 0 then summary := summary || jsonb_build_object('real_life_transactions.player_id', n); end if;

  -- 「NO ACTION／RESTRICT」的外鍵不會自動連帶刪除，這裡手動先刪（CASCADE 的資料庫自己會處理）
  for r in
    select c.conrelid::regclass::text as tbl, a.attname::text as col
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.player_list'::regclass
      and array_length(c.conkey, 1) = 1 and c.confdeltype in ('a', 'r')
    order by 1, 2
  loop
    execute format('delete from %s where %I = $1', r.tbl, r.col) using p_player_id;
    get diagnostics n = row_count;
    if n > 0 then summary := summary || jsonb_build_object(r.tbl || '.' || r.col, n); end if;
  end loop;

  delete from public.player_list where player_id = p_player_id;
  return summary;
end;
$$;

revoke all on function public.delete_player_cascade(uuid) from public, anon, authenticated;
grant execute on function public.delete_player_cascade(uuid) to service_role;

notify pgrst, 'reload schema';
