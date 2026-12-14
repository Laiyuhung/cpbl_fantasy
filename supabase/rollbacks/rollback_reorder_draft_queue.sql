-- 還原 20270145_reorder_draft_queue.sql（還原後要把網站退回逐筆 update 的版本）
drop function if exists public.reorder_draft_queue(uuid, uuid, uuid[]);
delete from public.schema_migrations where version = '20270145_reorder_draft_queue';
notify pgrst, 'reload schema';
