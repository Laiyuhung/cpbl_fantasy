drop trigger if exists trg_cpbl_box_touch on public.cpbl_game_boxscores;
drop function if exists public.cpbl_box_touch();
do $$
begin
  if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'cpbl_box_updates') then
    alter publication supabase_realtime drop table public.cpbl_box_updates;
  end if;
end $$;
drop table if exists public.cpbl_box_updates;
