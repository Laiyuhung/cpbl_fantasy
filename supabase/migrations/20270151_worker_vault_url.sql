-- #125：排程的回打網址改為正式 Cloudflare Worker。
-- 只更新 cpbl_app_url；其他 Vault secret 不讀取也不變更。
do $$
declare
  v_id uuid;
begin
  select id into strict v_id from vault.secrets where name = 'cpbl_app_url';
  perform vault.update_secret(v_id, 'https://cpbl-fantasy.cpblfantasy.workers.dev');
end $$;

insert into public.schema_migrations (version) values ('20270151_worker_vault_url') on conflict do nothing;
