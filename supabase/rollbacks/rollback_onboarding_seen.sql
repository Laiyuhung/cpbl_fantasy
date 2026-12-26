-- 還原 20270164_onboarding_seen.sql（只是少了「看過引導」的記錄；程式讀不到欄位時首頁不顯示引導）
alter table public.managers drop column if exists onboarding_seen_at;
delete from public.schema_migrations where version = '20270164_onboarding_seen';
