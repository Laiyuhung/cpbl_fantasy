-- 還原 20270183_draft_reorder_rounds.sql：可重複執行。
--   · 刪除 draft_reorder_rounds(uuid, jsonb)；其他函式與資料完全不動。
--   · 已經自訂過的每一輪順序留在 draft_picks（它們只是籤表資料）；之後若用 draft_reorder 調整第 1 輪，其他輪會依S型重算。
-- 網站端呼叫不到函式時會回「尚未啟用」的提示（不影響其他功能），所以還原後網站不用跟著改。

drop function if exists public.draft_reorder_rounds(uuid, jsonb);
notify pgrst, 'reload schema';
delete from public.schema_migrations where version = '20270183_draft_reorder_rounds';
