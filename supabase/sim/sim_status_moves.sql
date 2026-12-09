-- ============================================================================
-- 模擬「中職真實升降」（休賽季測試用）— 單獨一份，跟 sim_season_generate.sql 互不相干。
-- 貼到 Supabase SQL Editor 執行即可，可重複執行（會先清掉上一次的模擬升降再重建）。
-- 清除：執行 supabase/sim/sim_season_cleanup.sql（已含「升降模擬清除」），或單獨執行檔案最下面的清除指令。
--
-- 做了什麼（只寫 real_life_transactions 一張表；球員目前狀態由既有觸發器 trg_sync_cpbl_status 自動同步，
--   跟後台「中職升降登錄」一模一樣的流程，所以 real_life_player_status 不用手動改）：
--   1. 所有有球隊的球員在模擬起始日（2026-12-01）NEW_REGISTRATION → 二軍（MINOR）
--   2. 每隊 30 人在起始日 PROMOTION → 一軍（MAJOR）＝開季一軍名單
--   3. 起始日到「今天」之間的隨機升降（每隊）：
--        · 一軍名單最後 6 人 DEMOTION 降二軍；其中一半之後又 PROMOTION 升回來
--        · 二軍 4 人 PROMOTION 升一軍；其中 1 人之後又 DEMOTION 降回去
--        · 二軍 1 人 DEREGISTERED（註銷）
--      所有日期都 ≤ 今天（觸發器是看「最新一筆」決定狀態，未來日期會讓狀態提前變）；同一位球員的動作日期一定先後有序。
--   4. 味全龍 陳冠偉：一定是一軍 — 起始日登錄、今天 PROMOTION 升一軍（不會被隨機降級；找不到或同名同隊多人會直接報錯停下）
--   · 標記：所有模擬列的 notes 都以 'SIM_STATUS' 開頭，清除時只刪這些。
--   · 已經有「真實」升降紀錄（notes 不是 SIM_STATUS）的球員一律不碰（陳冠偉例外：只補一筆今天的 PROMOTION）。
--   · 同一批球員每次執行結果相同（用球員 ID 的雜湊排序，不是真隨機），方便重現。
--
-- ⚠ 本機與正式站共用同一個資料庫：執行後這些球員的「真實狀態」就是 MINOR／MAJOR／DEREGISTERED，
--   陣容頁的 NA 判斷、Waiver 的 NA 格檢查、球員頁的 NA／NR 標籤都會跟著變。測完請務必清除（清除後全部回到 UNREGISTERED）。
-- ============================================================================
do $$
declare
  v_start  date := date '2026-12-01';                                   -- 模擬起始日
  v_today  date := greatest((now() at time zone 'Asia/Taipei')::date, date '2026-12-04');
  v_cgw    uuid;
  v_cnt    int;
begin
  -- 0. 陳冠偉（味全龍）必須剛好一位
  select count(*) into v_cnt from public.player_list where name = '陳冠偉' and team = '味全龍';
  if v_cnt <> 1 then
    raise exception '找到 % 位「味全龍 陳冠偉」，需要剛好 1 位，停止', v_cnt;
  end if;
  select player_id into v_cgw from public.player_list where name = '陳冠偉' and team = '味全龍';

  -- 注意：created_at 一律用 clock_timestamp()（now() 在同一個交易裡固定不變，同一天的兩筆動作會分不出先後，觸發器就可能挑錯最新一筆）

  -- 1. 先清掉上一次的模擬升降（觸發器會自動把這些球員的狀態重新算回去）
  delete from public.real_life_transactions where notes like 'SIM_STATUS%';

  drop table if exists _sim_pool; drop table if exists _sim_down; drop table if exists _sim_up;

  -- 2. 球員池：有球隊、沒有真實升降紀錄、不是陳冠偉；每隊依球員 ID 雜湊排出固定順序 rn
  create temp table _sim_pool on commit drop as
  select p.player_id, p.team,
         row_number() over (partition by p.team order by md5(p.player_id::text || 'sim_status')) as rn
  from public.player_list p
  where p.team is not null and p.player_id <> v_cgw
    and not exists (select 1 from public.real_life_transactions t where t.player_id = p.player_id);

  -- 3. 全員登錄（二軍）
  insert into public.real_life_transactions (player_id, transaction_date, transaction_type, notes, created_at)
  select player_id, v_start, 'NEW_REGISTRATION', 'SIM_STATUS 季初登錄', clock_timestamp() from _sim_pool;

  -- 陳冠偉：沒有真實紀錄才補登錄（有的話就只補升一軍）
  if not exists (select 1 from public.real_life_transactions where player_id = v_cgw) then
    insert into public.real_life_transactions (player_id, transaction_date, transaction_type, notes, created_at)
    values (v_cgw, v_start, 'NEW_REGISTRATION', 'SIM_STATUS 季初登錄', clock_timestamp());
  end if;

  -- 4. 開季一軍：每隊前 30 人
  insert into public.real_life_transactions (player_id, transaction_date, transaction_type, notes, created_at)
  select player_id, v_start, 'PROMOTION', 'SIM_STATUS 開季一軍', clock_timestamp() from _sim_pool where rn <= 30;

  -- 5. 一軍最後 6 人（rn 25～30）降二軍：日期落在 起始日+1 ～ 今天-1
  create temp table _sim_down on commit drop as
  select player_id, rn,
         v_start + 1 + (abs(hashtext(player_id::text || 'down')) % (v_today - v_start - 1)) as d1
  from _sim_pool where rn between 25 and 30;

  insert into public.real_life_transactions (player_id, transaction_date, transaction_type, notes, created_at)
  select player_id, d1, 'DEMOTION', 'SIM_STATUS 降二軍', clock_timestamp() from _sim_down;

  -- 其中 rn 為偶數的又升回來：日期 d1+1 ～ 今天
  insert into public.real_life_transactions (player_id, transaction_date, transaction_type, notes, created_at)
  select player_id, d1 + 1 + (abs(hashtext(player_id::text || 'back')) % (v_today - d1)), 'PROMOTION', 'SIM_STATUS 升回一軍', clock_timestamp()
  from _sim_down where rn % 2 = 0;

  -- 6. 二軍 rn 31～34 升一軍；其中 rn=32 之後又降回去
  create temp table _sim_up on commit drop as
  select player_id, rn,
         v_start + 1 + (abs(hashtext(player_id::text || 'up')) % (v_today - v_start - 1)) as d1
  from _sim_pool where rn between 31 and 34;

  insert into public.real_life_transactions (player_id, transaction_date, transaction_type, notes, created_at)
  select player_id, d1, 'PROMOTION', 'SIM_STATUS 升一軍', clock_timestamp() from _sim_up;

  insert into public.real_life_transactions (player_id, transaction_date, transaction_type, notes, created_at)
  select player_id, d1 + 1 + (abs(hashtext(player_id::text || 'again')) % (v_today - d1)), 'DEMOTION', 'SIM_STATUS 再降二軍', clock_timestamp()
  from _sim_up where rn = 32;

  -- 7. 二軍 rn=46 註銷
  insert into public.real_life_transactions (player_id, transaction_date, transaction_type, notes, created_at)
  select player_id, v_start + 1 + (abs(hashtext(player_id::text || 'dereg')) % (v_today - v_start - 1)), 'DEREGISTERED', 'SIM_STATUS 註銷', clock_timestamp()
  from _sim_pool where rn = 46;

  -- 8. 味全龍 陳冠偉：今天升一軍
  insert into public.real_life_transactions (player_id, transaction_date, transaction_type, notes, created_at)
  values (v_cgw, v_today, 'PROMOTION', 'SIM_STATUS 升一軍（指定）', clock_timestamp());

  raise notice '模擬升降完成：起始日 %、今天 %', v_start, v_today;
end $$;

-- 結果：各隊各狀態人數＋陳冠偉目前狀態
select p.team, s.status, count(*) as players
from public.player_list p join public.real_life_player_status s using (player_id)
where p.team is not null
group by p.team, s.status order by p.team, s.status;

select p.name, p.team, s.status, s.last_transaction_date
from public.player_list p join public.real_life_player_status s using (player_id)
where p.name = '陳冠偉' and p.team = '味全龍';

-- ----------------------------------------------------------------------------
-- 單獨清除（只清升降模擬；也可以改跑 sim_season_cleanup.sql，裡面已包含這一段）：
--   delete from public.real_life_transactions where notes like 'SIM_STATUS%';
--   （刪除時觸發器會自動重算狀態：沒有紀錄的球員回到 UNREGISTERED）
-- ----------------------------------------------------------------------------
