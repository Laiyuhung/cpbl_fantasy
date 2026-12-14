-- #142（第 1 步）：選秀室的即時通知改用 Realtime Broadcast（由資料庫觸發器送出），為收回 anon 讀取權限做準備。
--
-- 為什麼：目前選秀室用 postgres_changes 訂閱 draft_picks、league_statuses，這要求 anon 對兩張表有 SELECT，
--   任何人拿公開的 anon key 就能讀所有聯盟的選秀結果。Broadcast 只送「有東西變了」的通知，內容不含選秀資料，
--   客戶端收到後照舊呼叫 API（有權限檢查）重抓。
--
-- 這份 migration 只新增觸發器與函式，既有的 postgres_changes 訂閱完全不受影響（兩種通知並存）。
-- 完整順序：① 套用這份 ② 部署會監聽 broadcast 的網站版本 ③ 確認選秀室即時更新正常 ④ 才套用 20270130_revoke_anon_draft_read.sql。
--
-- 頻道：topic = 'draft-room-' || league_id（與選秀室客戶端的 channel 名稱相同），event = 'draft_changed'，payload = { league_id, status? }（只有聯盟狀態改變時帶 status）。
-- 送出失敗不影響原本的寫入（例外被吞掉，只發警告）。

create or replace function public.draft_broadcast(p_league_id uuid, p_status text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform realtime.send(
    jsonb_strip_nulls(jsonb_build_object('league_id', p_league_id, 'status', p_status)),
    'draft_changed',
    'draft-room-' || p_league_id::text,
    false
  );
exception when others then
  raise warning 'draft_broadcast failed: %', sqlerrm;
end;
$$;

-- 選人、換下一位時限（UPDATE）：逐列
create or replace function public.trg_draft_picks_broadcast_row()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.draft_broadcast(new.league_id);
  return null;
end;
$$;

-- 產生／重置順位（INSERT、DELETE）：一個陳述式只送一次
create or replace function public.trg_draft_picks_broadcast_ins()
returns trigger language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  for v in select distinct league_id from new_rows loop perform public.draft_broadcast(v); end loop;
  return null;
end;
$$;
create or replace function public.trg_draft_picks_broadcast_del()
returns trigger language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  for v in select distinct league_id from old_rows loop perform public.draft_broadcast(v); end loop;
  return null;
end;
$$;

-- 聯盟狀態改變（選秀前→選秀中→選完…）
create or replace function public.trg_league_statuses_broadcast()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.draft_broadcast(new.league_id, new.status::text);
  return null;
end;
$$;

drop trigger if exists draft_picks_broadcast_row on public.draft_picks;
create trigger draft_picks_broadcast_row after update on public.draft_picks
  for each row execute function public.trg_draft_picks_broadcast_row();

drop trigger if exists draft_picks_broadcast_ins on public.draft_picks;
create trigger draft_picks_broadcast_ins after insert on public.draft_picks
  referencing new table as new_rows for each statement execute function public.trg_draft_picks_broadcast_ins();

drop trigger if exists draft_picks_broadcast_del on public.draft_picks;
create trigger draft_picks_broadcast_del after delete on public.draft_picks
  referencing old table as old_rows for each statement execute function public.trg_draft_picks_broadcast_del();

drop trigger if exists league_statuses_broadcast on public.league_statuses;
create trigger league_statuses_broadcast after update of status on public.league_statuses
  for each row when (old.status is distinct from new.status)
  execute function public.trg_league_statuses_broadcast();

revoke all on function public.draft_broadcast(uuid, text) from public, anon, authenticated;
revoke all on function public.trg_draft_picks_broadcast_row() from public, anon, authenticated;
revoke all on function public.trg_draft_picks_broadcast_ins() from public, anon, authenticated;
revoke all on function public.trg_draft_picks_broadcast_del() from public, anon, authenticated;
revoke all on function public.trg_league_statuses_broadcast() from public, anon, authenticated;

-- 登記為已執行（需要先套用 20270121_schema_migrations.sql）
insert into public.schema_migrations (version) values ('20270129_draft_broadcast') on conflict do nothing;
