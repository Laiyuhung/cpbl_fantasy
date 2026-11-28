-- 後台「刪除球員」：球員在其他表還有資料（數據、選秀、聯盟持有、交易…）時，原本會被外鍵擋下
-- （例如 update or delete on table "player_list" violates foreign key constraint "fk_pitching_stats_player"）。
-- 這份 SQL 建兩個函式，讓後台可以「先看影響、確認後一次連帶刪除」：
--   · player_delete_impact(球員)  ：列出刪掉這個球員會牽連哪些表、各幾筆（不刪任何東西）。
--   · delete_player_cascade(球員) ：在同一個資料庫交易裡，先刪掉所有引用這個球員的資料，再刪球員；
--                                   任何一步失敗就整個還原，不會刪到一半。
-- 兩個函式都是自動從資料庫的外鍵清單找出有哪些表引用 player_list（以後新增關聯表不用再改這裡）。
-- 不改任何既有的外鍵設定，也不影響其他地方的刪除行為；只有 service role（後台 API）能呼叫。
-- 可重複執行。

create or replace function public.player_delete_impact(p_player_id uuid)
returns table (table_name text, column_name text, on_delete text, row_count bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  n bigint;
begin
  for r in
    select c.conrelid::regclass::text as tbl, a.attname::text as col, c.confdeltype as del_type
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'public.player_list'::regclass and array_length(c.conkey, 1) = 1
    order by 1, 2
  loop
    execute format('select count(*) from %s where %I = $1', r.tbl, r.col) into n using p_player_id;
    if n > 0 then
      table_name := r.tbl;
      column_name := r.col;
      on_delete := case r.del_type when 'c' then 'CASCADE' else 'NO ACTION' end;
      row_count := n;
      return next;
    end if;
  end loop;
end;
$$;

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

revoke all on function public.player_delete_impact(uuid) from public, anon, authenticated;
revoke all on function public.delete_player_cascade(uuid) from public, anon, authenticated;
grant execute on function public.player_delete_impact(uuid) to service_role;
grant execute on function public.delete_player_cascade(uuid) to service_role;

notify pgrst, 'reload schema';
