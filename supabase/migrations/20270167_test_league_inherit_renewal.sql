-- #484：續開的聯盟自動繼承「測試聯盟」標記（維護者 2026-12-28 決定）。可重複執行。
-- 還原：supabase/rollbacks/rollback_test_league_inherit_renewal.sql
--
-- 背景：測試聯盟（test_league 表）不得影響玩家積分。續開聯盟會建立一個新的 league_id，只記 renewed_from = 舊聯盟，
-- 程式沒有複製 test_league 標記，所以續開出來的測試聯盟會被當成正式聯盟計分。
-- 做法：league_settings 新增一列時，若它的 renewed_from 在 test_league 內，就把新聯盟也加進 test_league（已存在就略過）。
--   · 只補「之後新建」的續聯盟；既有聯盟不受影響（目前正式庫唯一的續開測試聯盟已有標記）。
--   · 觸發器是 AFTER INSERT：新聯盟那一列已存在，test_league 對 league_settings 的外鍵不會擋。
--   · 失敗不會擋住建立聯盟（例外時只記 warning、仍回傳新列）。標記仍可在後台「聯盟監控」手動取消。

create or replace function public.trg_test_league_inherit_renewal()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.renewed_from is not null and exists (select 1 from public.test_league t where t.league_id = new.renewed_from) then
    insert into public.test_league (league_id) values (new.league_id) on conflict (league_id) do nothing;
  end if;
  return new;
exception when others then
  raise warning 'trg_test_league_inherit_renewal：未能繼承測試標記（league %）：%', new.league_id, sqlerrm;
  return new;
end;
$$;
revoke all on function public.trg_test_league_inherit_renewal() from public, anon, authenticated;
comment on function public.trg_test_league_inherit_renewal() is '續開聯盟時，若來源聯盟是測試聯盟，新聯盟也標為測試聯盟（#484）';

drop trigger if exists test_league_inherit_renewal on public.league_settings;
create trigger test_league_inherit_renewal
  after insert on public.league_settings
  for each row
  when (new.renewed_from is not null)
  execute function public.trg_test_league_inherit_renewal();

insert into public.schema_migrations (version) values ('20270167_test_league_inherit_renewal') on conflict do nothing;
