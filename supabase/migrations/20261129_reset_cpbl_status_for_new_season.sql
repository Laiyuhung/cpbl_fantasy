-- 新球季重置：把「季初登錄」「開季一軍」「中職升降登錄（真實異動）」「球員真實狀態」回到開季前的樣子。
--   這幾張表沒有「球季」欄位，每個球季都是同一份拿來用，所以換季時要清掉上一季的資料。
--   清掉之後：
--     · season_start_registration（季初登錄）、season_start_major（開季一軍）、real_life_transactions（中職升降登錄）→ 全部清空
--     · real_life_player_status（球員目前的真實狀態）→ 全部回到 UNREGISTERED（未註冊，畫面顯示 NR）
--   新球季開始時，照原本流程：後台「球員管理」把季初登錄的球員點為「已登錄」→ 狀態變成 MINOR（二軍）；
--   再把開季一軍的點為「一軍」→ 變成 MAJOR（一軍）；之後的升降用「中職升降登錄」。
--   （觸發器 trg_auto_apply_reg／trg_auto_apply_major 不變，重新匯入時會自動寫異動紀錄並同步狀態）
-- 安全：
--   · 清空前先把四張表的內容原封不動複製到 *_2026 封存表（只有 service role 能讀，已開 RLS）。
--   · 封存表已存在就不會覆蓋（所以誤跑第二次不會把封存洗掉，也不會再清一次已經是空的資料）。
--   · 不動 player_list、各聯盟的陣容／持有紀錄、每日數據；只動上面四張表。
-- 想讓「所有球員一開始都是二軍（MINOR）」而不是「未註冊（NR）」：把最後的 update 裡的 'UNREGISTERED' 改成 'MINOR'。

do $$
declare
  t text;
begin
  foreach t in array array['season_start_registration', 'season_start_major', 'real_life_transactions', 'real_life_player_status'] loop
    if to_regclass('public.' || t || '_2026') is null then
      execute format('create table public.%I as select * from public.%I', t || '_2026', t);
      execute format('alter table public.%I enable row level security', t || '_2026');
      execute format('revoke all on public.%I from anon, authenticated', t || '_2026');
      execute format('grant all on public.%I to service_role', t || '_2026');
      execute format('comment on table public.%I is %L', t || '_2026', '2026 球季結束時的 ' || t || ' 封存（新球季重置前的備份）');
    else
      raise notice '封存表 %_2026 已存在，不覆蓋', t;
    end if;
  end loop;
end $$;

-- 清空（TRUNCATE 不會觸發逐列的刪除觸發器，所以不會一筆一筆去改狀態）
truncate table public.season_start_major, public.season_start_registration, public.real_life_transactions;

-- 所有球員的真實狀態回到「未註冊」
update public.real_life_player_status
set status = 'UNREGISTERED', last_transaction_date = null, updated_at = now();

-- 之後新增的球員，由 init_player_status 觸發器預設為 UNREGISTERED，不用另外處理。
notify pgrst, 'reload schema';
