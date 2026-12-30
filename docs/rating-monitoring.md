# 玩家積分系統（#484）監控查詢

給維護者在 Supabase SQL Editor 直接貼上使用的唯讀查詢（全部是 `select`，不會改任何資料）。開啟總開關前的檢查請用
`npm run rating:preseason`（見 issue #498；寫到檔案用 `npm run --silent rating:preseason -- --out report.md`；`--silent` 讓 npm 不回顯指令，避免把你輸入的路徑印出來）；這份文件是「開啟之後」每天、每週要看的東西。

> 「已參賽帳號」＝ `manager_ratings` 裡有一列的玩家（第一場結算時才會有列，沒打過的帳號不在表內，視為 500）。

## 1. 守恆：所有已參賽帳號的戰績分總和 = 500 × 人數（每天看一次，開啟後第一個結算日一定要看）

```sql
select count(*) as players,
       round(sum(rating)::numeric, 6) as total,
       500.0 * count(*) as expected,
       round((sum(rating) - 500.0 * count(*))::numeric, 9) as diff   -- 應該約等於 0（浮點誤差 < 1e-6）
from public.manager_ratings;
```

`diff` 不是約 0 → 先把開關關掉（`update public.system_settings set value_bool = false where key = 'rating_enabled';`），再回報。
積分是「可由對戰整批重放出來的衍生資料」，關掉後不會永久損壞。

## 2. 目前分布與活躍玩家平均（每週看一次；調整等級分數段與 λ 的依據）

```sql
select count(*) as players_all,                                                      -- 所有已參賽帳號
       round(avg(rating)::numeric, 6) as mean_all,                                   -- 所有已參賽帳號（不篩選）的平均：有資料時恆為 500（與第 1 節同一件事）；manager_ratings 完全沒有資料時是 NULL（開季前正常）
       count(*) filter (where games >= 10) as players_10plus,                        -- 滿 10 場（走出定位期）的玩家數
       round((avg(rating) filter (where games >= 10))::numeric, 2) as mean_10plus,   -- 只含滿 10 場的玩家：不會恆為 500，只是分布的參考
       round((avg(rating) filter (where last_batch_date >= current_date - 60))::numeric, 2) as mean_active, -- 近 60 天有結算過的玩家（僅觀察；不要求滿 10 場，所以沒有人滿 10 場時仍可能有值）；沒有人在近 60 天內結算過時是 NULL。棄坑的人帶著偏低分數留在池子裡，略高於 500 是正常的
       round((stddev_pop(rating) filter (where games >= 10))::numeric, 1) as sd,     -- 以下分布都只看滿 10 場的玩家（定位期不計）
       round((min(rating) filter (where games >= 10))::numeric, 1) as min,
       round((percentile_cont(0.1) within group (order by rating) filter (where games >= 10))::numeric, 1) as p10,
       round((percentile_cont(0.5) within group (order by rating) filter (where games >= 10))::numeric, 1) as p50,
       round((percentile_cont(0.9) within group (order by rating) filter (where games >= 10))::numeric, 1) as p90,
       round((max(rating) filter (where games >= 10))::numeric, 1) as max
from public.manager_ratings;
```

怎麼看：
- `mean_all` 不是約 500 → 守恆壞了，照第 1 節處理。`mean_all` 是 NULL 代表 `manager_ratings` 是空的（還沒有任何結算），開季前正常，不是錯誤。
- `mean_10plus`、`mean_active` 偏離 500 **不是錯誤**：前者只含「已走出定位期」的玩家，後者只含近期還有打的玩家。
- 還沒有人滿 10 場時（開季前幾週），`players_10plus` 是 0，`mean_10plus`、`sd`、`min`、`p10`、`p50`、`p90`、`max` 這些只看滿 10 場玩家的欄位會是 NULL，這是正常的。
- **`mean_active` 不受這個影響**：它只篩選「近 60 天有結算」，不要求滿 10 場，所以還沒有人滿 10 場時它仍可能有值（反過來，玩家都滿 10 場但 60 天內都沒有結算時，`mean_active` 是 NULL）。不要把它當成「已走出定位期」的指標。

注意：錨點拉回會壓縮分布（2026 離線驗證標準差約 50.6 → 40.4）。調整等級分數段時用「含錨點拉回」的這個分布，不要用純 Elo 的想像。

## 3. `rating-settle` 排程的業務結果（每天看一次）

排程每天台灣 01:10 呼叫網站，結果由網站寫進 `cron_business_runs`（pg_net 不保存網站的回應，所以只看 `cron.job_run_details` 看不到成敗）。

```sql
select to_char(ran_at at time zone 'Asia/Taipei', 'MM-DD HH24:MI') as ran_taipei, ok, left(error, 120) as error, detail
from public.cron_business_runs
where jobname = 'rating-settle'
order by ran_at desc
limit 14;
```

怎麼看 `detail`：
- 「積分結算開關關閉，沒有結算」：開關還沒開（開啟前每天一筆，正常）。
- 「結算 N 場、M 位玩家；…」：正常結算。後面若有「略過 N 場」「找不到計分方式 N 場」代表資料異常，**不應該出現**，請回報。
- 「讀取每週成績 T 毫秒」：**T 不可接近 4000**（進行中賽季的 `v_weekly_manager_stats` 是即時計算，PostgREST 單一請求有 8 秒上限）。
- 「已套用季末拉回 N 次」：過了 1 月 1 日的第一次結算會出現一次，之後不再出現。
- 「本次沒有寫入（另一個結算正在寫入／讀取後資料又被別的結算改過）」：偶爾一次沒關係，連續多天出現要回報。
- `ok = false`：失敗，看 `error`（例如「要重寫的歷史列約 N MB…超過單次上限」代表重放要重寫的歷史太多，需要分次處理）。

連續失敗的天數與讀取時間趨勢：

```sql
select to_char((ran_at at time zone 'Asia/Taipei')::date, 'MM-DD') as day,
       count(*) as runs,
       count(*) filter (where ok is not true) as failed,
       max((substring(detail from '讀取每週成績 ([0-9]+) 毫秒'))::int) as weekly_read_ms
from public.cron_business_runs
where jobname = 'rating-settle' and ran_at > now() - interval '30 days'
group by 1
order by 1 desc;
```

排程本身有沒有被 pg_cron 執行（只代表「請求已送出」）：

```sql
select to_char(start_time at time zone 'Asia/Taipei', 'MM-DD HH24:MI') as started_taipei, status, return_message
from cron.job_run_details d
join cron.job j on j.jobid = d.jobid
where j.jobname = 'rating-settle'
order by start_time desc
limit 7;
```

## 4. 結算進度與歷史表

```sql
-- 每個結算日結算了多少列、多少位玩家（每場對戰兩列）；最新一個結算日應該是「昨天結束的對戰」
select batch_date, count(*) as rows, count(distinct manager_id) as players,
       round(sum(delta)::numeric, 9) as sum_delta,          -- 純對戰那一步是零和：應約等於 0
       round(sum(anchor_pull)::numeric, 9) as sum_pull       -- 同一批錨點拉回總和也是 0
from public.manager_rating_history
group by batch_date
order by batch_date desc
limit 14;

-- 沒有早於起算日（2027-01-01）的列（不回補 2026）：應為 0
select count(*) as before_epoch from public.manager_rating_history where batch_date < '2027-01-01';
```

注意 `sum_delta` 只在「同一批裡的所有對戰雙方」都有列時才是 0；每場對戰兩位玩家各一列、Δ 恰好相反，所以每個結算日的 `sum_delta` 都應約等於 0。

## 5. 抽查單場對戰（手算驗證）

```sql
-- 拿最近結算的幾場，用 src/lib/shared/rating.js 的公式手算 expected、delta（K 欄已包含 lsi_multiplier）
select h.batch_date, h.scoring_type, h.playoff, h.result,
       round(h.rating_before::numeric, 2) as before, round(h.expected::numeric, 4) as expected, round(h.score::numeric, 3) as score,
       round(h.k::numeric, 2) as k, round(h.lsi_multiplier::numeric, 4) as lsi_mult, round(h.delta::numeric, 3) as delta, round(h.anchor_pull::numeric, 3) as pull
from public.manager_rating_history h
order by h.batch_date desc, h.matchup_id
limit 10;
```

公式：`expected = 1 / (1 + 10^((對手結算前分數 − 我的結算前分數) / 200))`，`delta = k × (score − expected)`。

## 6. 季末拉回（每年 1 月 1 日之後的第一次結算）

賽季邊界是每個日曆年的 1 月 1 日：重放時把所有已有積分的玩家往 500 拉回 25%（`500 + 0.75 × (分數 − 500)`），**不寫進歷史表**（歷史列的「結算前分數」本來就已含拉回）；
`manager_ratings` 在邊界當天起、下一次結算（01:10）就會更新。檢查方式：

```sql
-- 前後兩次查詢的 mean_all 都應是 500；sd 在邊界之後約為邊界之前的 75%（所有人與 500 的距離都縮成 75%）
select count(*) as players, round(avg(rating)::numeric, 6) as mean_all, round(stddev_pop(rating)::numeric, 2) as sd
from public.manager_ratings;
```

> 邊界前（例如 12 月底）先把這個查詢的結果存起來，1 月 2 日之後再查一次對照。

## 7. 緊急停用與還原

```sql
-- 停用（已寫入的戰績分保留，只是停止更新）
update public.system_settings set value_bool = false, updated_at = now() where key = 'rating_enabled';
```

還原整套資料表與排程：`supabase/rollbacks/` 下對應的 `rollback_rating_*.sql`（由新到舊依序執行）。
