-- 還原 20270144_cpbl_trans_tick.sql（注意：還原後要同時把網站退回「mode=live 順便跑升降登錄」的版本，否則升降登錄不會自動跑）
select cron.unschedule('cpbl-trans-tick') where exists (select 1 from cron.job where jobname = 'cpbl-trans-tick');
drop function if exists public.cpbl_trans_tick();
delete from public.schema_migrations where version = '20270144_cpbl_trans_tick';
