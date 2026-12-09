-- 額度帳本加「操作者」欄位：管理員手動補發／扣回時記下是哪位管理員做的（原本只寫在備註文字裡）。
-- 可重複執行。舊的紀錄 created_by 是空的（只有備註）。程式在欄位還沒建好時會自動退回舊的寫法，所以先上程式再執行 SQL 也不會壞。
-- 還原：rollback_quota_ledger_created_by.sql
alter table public.league_quota_ledger
  add column if not exists created_by uuid references public.managers(manager_id) on delete set null;
