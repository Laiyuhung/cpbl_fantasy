-- player_list.original_name（後台叫「別名」）：和 name 一樣的就不用存，一律存 NULL（空白也當成 NULL）。
--   · 前台各頁本來就只在「原名和名稱不同」時才顯示原名，所以不影響顯示；搜尋另外比對 name，也不受影響。
--   · 加一個觸發器，之後新增／修改球員時自動套用同樣規則，不會再存回「和名稱一樣的原名」。
--   · 這裡只動 original_name，不碰 team，所以不會觸發轉隊紀錄。
-- 可重複執行。

create or replace function public.normalize_player_original_name()
returns trigger
language plpgsql
as $$
begin
  new.original_name := nullif(btrim(new.original_name), '');
  if new.original_name is not null and new.original_name = btrim(coalesce(new.name, '')) then
    new.original_name := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_normalize_player_original_name on public.player_list;
create trigger trg_normalize_player_original_name
  before insert or update of name, original_name on public.player_list
  for each row execute function public.normalize_player_original_name();

-- 既有資料：和名稱相同（或空白）的原名清成 NULL
update public.player_list
set original_name = null
where original_name is not null
  and (btrim(original_name) = '' or original_name = btrim(coalesce(name, '')));
