-- 資安修正：把整個資料庫從「拿到公開金鑰的人都能讀寫」收回成「只有後端能存取」。
--
-- 事前狀況（2026-11 盤點）：public 底下 48 張資料表只有 1 張開了 RLS，`anon`（網站前端公開的金鑰）對其餘 47 張
-- 都有完整的 SELECT／INSERT／UPDATE／DELETE 權限 —— 包含 managers（email、密碼雜湊、驗證 token）、
-- portaly_payments（付款人 email），任何人都能直接讀取、竄改、刪除。
--
-- 網站沒有使用 Supabase Auth（登入是自己簽的 cookie），所以 RLS 政策無法辨識「使用者是誰」；
-- 正確的做法是：資料表全部鎖起來，所有存取一律經過網站後端 API（用 service role，且 API 自己檢查登入與權限）。
-- 程式碼已經改好：後端全部改用 service role、前端不再直接查資料庫（改呼叫 API）。
--
-- ⚠ 套用順序：務必「先部署新版網站程式」，再執行這份 SQL。
--   資料庫是本機與正式站共用的；舊版程式碼用公開金鑰查詢，一旦套用這份 SQL 就會全部失敗。
--   萬一出狀況，立刻執行 20261119_rls_hardening_rollback.sql 還原。
--
-- 可重複執行。只改權限與 RLS 開關，不動任何資料。

-- ── 1. 所有資料表開啟 RLS（沒有任何政策 = 對 anon／authenticated 全部拒絕；service role 不受影響）──
do $$
declare r record;
begin
  for r in
    select c.relname
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  loop
    execute format('alter table public.%I enable row level security', r.relname);
  end loop;
end $$;

-- ── 2. 收回 anon／authenticated 在 public 的所有權限（資料表、檢視表、序列）──
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- ── 3. 資料庫函式預設會開放給所有人（PUBLIC）執行 —— 收回，只留給後端與資料庫本身 ──
--    例如 fn_reset_failed_drafts、auto_apply_*、clear_unclaimed_waivers_to_fa 目前任何人都能呼叫。
revoke execute on all functions in schema public from public, anon, authenticated;
grant  execute on all functions in schema public to service_role, postgres;

-- ── 4. 以後新增的資料表／序列／函式也不要自動開放給 anon ──
alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke execute on functions from public, anon, authenticated;
alter default privileges for role postgres in schema public grant  execute on functions to service_role;

-- ── 5. 付款資料不可公開讀取 ──
drop policy if exists "Public Read Access" on public.portaly_payments;

-- ── 6. 唯一例外：選秀室的即時推送（Supabase Realtime）需要 anon 能「唯讀」這兩張表 ──
--    只開 SELECT，且完全不給寫入。內容是選秀順位與聯盟狀態（沒有個資）。
grant select on public.draft_picks, public.league_statuses to anon;
drop policy if exists "draft_picks_realtime_read" on public.draft_picks;
create policy "draft_picks_realtime_read" on public.draft_picks for select to anon using (true);
drop policy if exists "league_statuses_realtime_read" on public.league_statuses;
create policy "league_statuses_realtime_read" on public.league_statuses for select to anon using (true);
