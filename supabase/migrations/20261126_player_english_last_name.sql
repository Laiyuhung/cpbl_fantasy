-- player_list 新增「英文姓」english_last_name：球員頭像要像球衣背面，顯示「英文姓 + 英文球隊簡稱」。
--   · 沒填的球員，頭像先顯示原本的中文姓名（不會空白），後台「球員管理」可以逐一補上。
--   · 只放姓氏（例如 MACUARE、O'Loughlin、De La Cruz），大小寫照填，頭像上會自動轉大寫。
--   · 限制：不能有頭尾空白、不能是空字串、最多 30 字；沒有就存 NULL。
-- 可重複執行。

alter table public.player_list add column if not exists english_last_name text;

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.player_list'::regclass and conname = 'player_list_english_last_name_chk') then
    alter table public.player_list
      add constraint player_list_english_last_name_chk
      check (english_last_name is null or (english_last_name = btrim(english_last_name) and char_length(english_last_name) between 1 and 30));
  end if;
end $$;

comment on column public.player_list.english_last_name is '英文姓（頭像顯示用，球衣背面樣式）；沒填就用中文姓名';

-- 通知 Supabase 的 API 重新載入資料表結構（新欄位才馬上認得；沒做的話偶爾會出現「Could not find the column ... in the schema cache」）
notify pgrst, 'reload schema';
