-- 還原 20261220_trade_major_on_na.sql：把插入的「一軍球員放 NA」檢查段拿掉
do $$
declare
  d  text;
  nd text;
begin
  select pg_get_functiondef(p.oid) into d
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'process_accepted_trades';
  if d is null then raise exception '找不到函式 process_accepted_trades'; end if;
  nd := regexp_replace(d, '[ ]*-- \[MAJOR_ON_NA_CHECK_BEGIN\].*?-- \[MAJOR_ON_NA_CHECK_END\]\n\n', '');
  if nd = d then raise notice '沒有找到檢查段，不需要還原'; return; end if;
  execute nd;
  raise notice '已還原 process_accepted_trades';
end $$;
