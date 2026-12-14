# supabase/

| 資料夾 | 內容 |
|---|---|
| `migrations/` | 要手動貼到 Supabase SQL Editor 執行的 migration，檔名 `YYYYMMDD_說明.sql`（同一天有多份時，之後新增的請用新的日期，不要再共用日期前綴） |
| `rollbacks/` | 對應的還原檔 `rollback_說明.sql`（以前和 migration 混在一起） |
| `baseline/` | `00000000_baseline.sql`：資料庫目前的完整結構（自動產生，只供對照）；`seed_schema_migrations.sql`：補登記舊 migration |
| `scripts/dump-baseline.mjs` | 重新產生 baseline：`node supabase/scripts/dump-baseline.mjs > supabase/baseline/00000000_baseline.sql` |
| `dump/` | 函式、view、排程等的舊匯出（參考用） |
| `FUNCTIONS.md` | 函式與排程索引 |

## 執行 migration 的流程
1. 先看檔案開頭的說明（做什麼、有沒有前置條件）。
2. 貼到 SQL Editor 執行；每份新的 migration 最後一行會自動登記到 `public.schema_migrations`。
3. 要還原：執行 `rollbacks/` 裡對應的檔案。
4. 查哪些已執行：`select * from public.schema_migrations order by version;`
5. 結構有大改後，重新產生 baseline 並一起提交。

## 已知的重複日期前綴（歷史遺留，不要改檔名）
`20250714`、`20261116`、`20261204`、`20261205`、`20261206`、`20261207` 各有多份。程式裡有些錯誤訊息直接寫了這些檔名（例如 `20270107…`），改檔名會讓訊息對不上；所以只約定「之後不再重複」。
