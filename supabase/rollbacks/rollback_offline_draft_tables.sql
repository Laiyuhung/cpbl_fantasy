-- 還原 20270179_offline_draft_tables.sql：刪除三張手動登錄資料表（裡面的草稿與稽核紀錄會一起刪掉）。可重複執行。
-- 要先還原 20270180（rollback_offline_draft_functions.sql）：那裡的函式與觸發器用到這些表。這裡不用 cascade，有依賴時會直接報錯。

drop table if exists public.league_offline_draft_entries;
drop table if exists public.league_offline_draft_audit;
drop table if exists public.league_offline_drafts;

notify pgrst, 'reload schema';

delete from public.schema_migrations where version = '20270179_offline_draft_tables';
