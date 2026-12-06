-- 新版程式（全站改讀 cpbl_schedule）部署到正式環境、確認沒問題之後再執行。
-- 刪掉 20261209_merge_cpbl_schedule.sql 為了部署空窗期留下的舊名稱相容視圖 cpbl_schedule_2026。只是視圖，不影響任何資料。
-- 封存資料表 cpbl_schedule_2026_archive 不會動（合併前的 719 筆原樣留著；確定不需要之後再自己刪）。
drop view if exists public.cpbl_schedule_2026;
