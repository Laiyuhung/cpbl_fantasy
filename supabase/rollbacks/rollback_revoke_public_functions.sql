-- 還原 20270140（會重新把函式開放給 anon／authenticated，不建議；除非確定有東西因此壞掉）
grant execute on all functions in schema public to public, anon, authenticated;
alter default privileges for role postgres grant execute on functions to public;
delete from public.schema_migrations where version = '20270140_revoke_public_functions';
