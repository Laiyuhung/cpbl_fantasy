# 積分系統乾跑報告（issue #484 PR 1）

> 產生時間：2026-12-28。資料來源：正式資料庫（唯讀交易，沒有寫入）。只含彙總數字，不含任何玩家或聯盟識別資訊。第 1～5 節由 `node scripts/rating-dryrun.mjs` 產生，第 6 節是人工撰寫的結論。

## 1. 資料範圍與聯盟設定

- 資料庫聯盟共 **64** 個，其中測試盟（`test_league`）**4** 個，排除後正式盟 **60** 個（本報告後面都是排除測試盟的數字）。
- 正式盟成員數（隊數）：最小 2、P25 4、中位 6、P75 6、最大 10；成員數 ≤ 2 的小聯盟 2 個。

| 計分方式 | 聯盟數 | 隊數（成員） | 已定案對戰 | 對戰週數（聯盟×週） |
|---|---|---|---|---|
| Head-to-Head | 51 | 296 | 2679 | 968 |
| Head-to-Head One Win | 3 | 16 | 155 | 61 |
| Head-to-Head Fantasy Points | 6 | 42 | 377 | 115 |

**類別設定組合**：57 種（計分方式 × 打擊類別 × 投手類別完全相同才算同一種）。前幾名：

| 計分方式 | 聯盟數 | 隊數 | 已定案對戰 | 打擊類別 | 投手類別 |
|---|---|---|---|---|---|
| H2H | 2 | 14 | 125 | Batting Average (AVG), Home Runs (HR), On-base + Slugging Percentage (OPS), Runs (R), Runs Batted In (RBI), Stolen Bases (SB) | (Walks + Hits)/ Innings Pitched (WHIP), Earned Run Average (ERA), Quality Starts (QS), Saves + Holds (SV+HLD), Strikeouts (K), Wins (W) |
| H2H | 2 | 16 | 149 | Batting Average (AVG), Home Runs (HR), On-base + Slugging Percentage (OPS), Runs (R), Runs Batted In (RBI), Stolen Bases (SB), Strikeouts (K), Walks (BB) | (Walks + Hits)/ Innings Pitched (WHIP), Earned Run Average (ERA), Innings Pitched (IP), Saves + Holds (SV+HLD), Strikeouts (K), Strikeouts per Nine Innings (K/9), Walks (BB), Wins (W) |
| H2H Fantasy Points | 2 | 12 | 111 | Caught Stealing (CS), Hit By Pitch (HBP), Runs (R), Runs Batted In (RBI), Stolen Bases (SB), Total Bases (TB), Walks (BB) | Earned Runs (ER), Hit Batters (HBP), Hits (H), Innings Pitched (IP), Quality Starts (QS), Saves + Holds (SV+HLD), Strikeouts (K), Walks (BB) |
| H2H | 1 | 6 | 51 | Hits (H), Home Runs (HR), On-base Percentage (OBP), Runs (R), Runs Batted In (RBI), Slugging Percentage (SLG), Stolen Bases (SB), Strikeouts (K) | (Walks + Hits)/ Innings Pitched (WHIP), Earned Run Average (ERA), Innings Pitched (IP), Quality Starts (QS), Relief Appearances (RAPP), Relief Losses (RL), Saves + Holds (SV+HLD), Strikeouts per Nine Innings (K/9) |
| H2H | 1 | 6 | 51 | Batting Average (AVG), Extra Base Hits (XBH), Hits (H), Home Runs (HR), On-base + Slugging Percentage (OPS), On-base Percentage (OBP), Runs Batted In (RBI), Stolen Bases (SB), Total Bases (TB), Walks (BB) | (Walks + Hits)/ Innings Pitched (WHIP), Earned Run Average (ERA), Hits Per Nine Innings (H/9), Losses (L), Quality Starts (QS), Saves + Holds (SV+HLD), Strikeouts (K), Strikeouts per Nine Innings (K/9), Walks Per Nine Innings (BB/9), Wins (W) |
| H2H | 1 | 4 | 35 | Batting Average (AVG), Home Runs (HR), On-base + Slugging Percentage (OPS), Runs (R), Runs Batted In (RBI), Stolen Bases (SB), Strikeouts (K), Walks (BB) | (Walks + Hits)/ Innings Pitched (WHIP), Earned Run Average (ERA), Holds (HLD), Quality Starts (QS), Saves (SV), Strikeout to Walk Ratio (K/BB), Strikeouts (K), Wins (W) |
| H2H | 1 | 6 | 57 | Extra Base Hits (XBH), Home Runs (HR), On-base Percentage (OBP), Runs (R), Stolen Bases (SB), Strikeouts (K) | (Walks + Hits)/ Innings Pitched (WHIP), Earned Run Average (ERA), Saves + Holds (SV+HLD), Strikeouts per Nine Innings (K/9), Walks Per Nine Innings (BB/9), Wins (W) |
| H2H | 1 | 4 | 33 | Hits (H), Home Runs (HR), On-base Percentage (OBP), Slugging Percentage (SLG), Stolen Bases (SB), Strikeouts (K), Walks (BB) | (Walks + Hits)/ Innings Pitched (WHIP), Earned Run Average (ERA), Hits Per Nine Innings (H/9), Quality Starts (QS), Saves + Holds (SV+HLD), Strikeouts (K) |
| H2H | 1 | 6 | 56 | Hits (H), Home Runs (HR), On-base + Slugging Percentage (OPS), Runs Batted In (RBI), Stolen Bases (SB), Total Bases (TB) | Complete Games (CG), Earned Run Average (ERA), No Hitters (NH), Quality Starts (QS), Saves + Holds (SV+HLD), Wins (W) |
| H2H | 1 | 6 | 60 | Batting Average (AVG), Hits (H), Hitting for the Cycle (CYC), Home Runs (HR), On-base + Slugging Percentage (OPS), Stolen Bases (SB), Strikeouts (K), Total Bases (TB) | Earned Run Average (ERA), Earned Runs (ER), Losses (L), Outs (OUT), Quality Starts (QS), Saves + Holds (SV+HLD), Strikeouts (K), Wins (W) |

類別制（含 One Win）聯盟共 54 個；各統計欄位被多少個聯盟採用（全站共同百分位只能比「有用到同一類別」的隊伍）：

| 統計欄位 | 聯盟數 |
|---|---|
| `b_hr` | 53 |
| `b_rbi` | 48 |
| `p_era` | 48 |
| `p_w` | 48 |
| `p_k` | 48 |
| `b_sb` | 46 |
| `b_avg` | 43 |
| `b_h` | 40 |
| `p_whip` | 39 |
| `b_ops` | 39 |
| `b_r` | 37 |
| `b_k` | 33 |
| `p_qs` | 32 |
| `b_bb` | 30 |
| `p_sv` | 30 |
| `p_hld` | 28 |
| `p_bb` | 26 |
| `p_svhld` | 25 |
| `b_obp` | 19 |
| `p_l` | 18 |
| `p_k/9` | 17 |
| `p_h` | 15 |
| `p_ip` | 14 |
| `b_tb` | 14 |
| `p_hr` | 13 |
| `p_k/bb` | 12 |
| `p_outs` | 11 |
| `b_xbh` | 10 |
| `p_er` | 10 |
| `b_slg` | 9 |
| `b_gidp` | 9 |
| `b_3b` | 7 |
| `p_bb/9` | 6 |
| `p_h/9` | 6 |
| `p_cg` | 6 |
| `p_nh` | 6 |
| `b_1b` | 6 |
| `b_2b` | 6 |
| `p_sho` | 6 |
| `b_hbp` | 6 |
| `p_hbp` | 6 |
| `p_rapp` | 5 |
| `b_cyc` | 5 |
| `b_pa` | 5 |
| `b_cs` | 4 |
| `p_pg` | 4 |
| `p_obpa` | 4 |
| `b_sh` | 4 |
| `p_app` | 4 |
| `p_gs` | 4 |
| `b_gp` | 3 |
| `b_ab` | 3 |
| `b_sf` | 3 |
| `p_rl` | 2 |
| `p_tbf` | 2 |
| `p_pc` | 2 |
| `p_rw` | 2 |
| `p_ra` | 2 |
| `p_win%` | 2 |
| `p_ibb` | 1 |

## 2. 資料結構與可行性

| 需要的資料 | 在哪裡 | 結論 |
|---|---|---|
| 每場對戰的勝負 | `league_matchups.winner_manager_id`／`is_tie` | 可取得。已定案 = `winner_manager_id` 不為空或 `is_tie`；`manager_id_b` 為空是輪空（本資料 0 場）。 |
| 類別比分 | `league_matchups.score_a/score_b`（類別制 = 贏下的類別數，`tie_categories_count` = 平手類別數）；封存聯盟另有 `archived_matchup_categories`（每類別勝負） | 可取得。類別制與 One Win 可算類別得分比例；Fantasy Points 的 score 是權重加總積分，**不能換成類別比例**，只能用勝負。 |
| 球隊每週各類別成績 | `v_weekly_manager_stats`（封存聯盟讀 `archived_weekly_manager_stats`，其餘即時計算），key = (league_id, week_number, manager_id)，欄位 `b_*`／`p_*`／`week_start` | 可取得，可算全站百分位。 |

- 正式盟對戰 3211 場（非輪空 3211、已定案 3211、未定案 0，其中和局 213、季後賽 170）。對戰結束日範圍 2026-04-05 ～ 2026-10-04。
- 正式盟狀態：finished 60；已封存 60 個。
- 類別明細覆蓋：已定案對戰中有 `archived_matchup_categories` 明細的 3211 場（100.0%）。
- 一致性檢查：類別制／One Win 對戰中，明細算出的類別得分與 `score_a/score_b` 不同的 0 場（檢查 2834 場）。
- 週統計列 6849 列（playoffs 668、regular_season 5687、preparation 494）；已定案對戰的雙方當週缺統計列的有 400 邊。

### 缺口

- `tie_categories_count` 只有「Head-to-Head」會寫入，One Win 固定為 0；One Win 的平手類別數要從 `archived_matchup_categories` 或統計列重算（封存聯盟有明細，**新賽季的聯盟沒有明細**，正式結算函式要自己算類別比例）。
- `archived_matchup_categories` 與 `archived_weekly_manager_stats` 只含已封存聯盟；進行中的聯盟要用 `v_weekly_manager_stats`（即時計算，較慢，結算函式要考慮效能與只算已結束的週）。
- 和局（`is_tie`）在季後賽另有 `tiebreak_winner_id`；積分一律視為和局（0.5），不採用加賽勝者。
- Fantasy Points 各聯盟的權重不同（`league_stat_category_weights`），積分不能跨聯盟比較，**不納入全站週表現 P**。

## 3. 續聯盟與測試標記

- 資料庫有 1 個續開來的聯盟（`renewed_from` 不為空）；其中來源與新聯盟都被標為測試盟的 1 個；兩者標記不一致的 0 個。
- 程式面（讀 `src/app/api/league-settings/route.js`、`membership/renew.js`、`adminLeague`）：建立續開聯盟時只寫入 `renewed_from`，**沒有任何地方複製 `test_league` 標記**；標記只有後台「聯盟監控」的 `POST /api/admin/leagues/[leagueId]/test-flag` 會寫。`test_league` 只有 `league_id` 一欄，沒有時間或操作者欄位，無法從資料判斷標記是誰、何時加的；依程式面推論，目前續開的 TEST0117 是後台手動補標。
- **建議補在哪裡（本 PR 不修）**：(1) 建立聯盟 API 在寫入 `renewed_from` 之後，若來源聯盟在 `test_league` 就同步 upsert 新聯盟；或 (2) 資料庫在 `league_settings` 加 AFTER INSERT 觸發器，`renewed_from` 不為空且來源在 `test_league` 時插入。另外結算函式可在「排除測試盟」時順著 `renewed_from` 鏈檢查，雙重保險。

## 4. 戰績分乾跑（不含實力分／LSI）

規則：已定案、非輪空、非測試盟的對戰；依結束日分批，**同一批一律用批次開始時的戰績分與場數**；同一場雙方 K 相同（兩人平均），定位期 K = 36、之後 24、季後賽 × 1.5；S = 0.7 × 勝負 + 0.3 × 類別得分比例（Fantasy Points 只看勝負）；E 的分母 200。

- 結算 3211 場、22 個批次（同一結束日算一批；每批 1–177 場，中位 174）；參賽玩家 **326** 人。
- 同時在多個聯盟的玩家 25 人；同一批次內有 2 場以上對戰的玩家 25 人（427 次）。這些人用「週初分」與「滾動」會有差異（見下表）。
- **守恆檢查**：戰績分總和 163000.00，應為 500 × 326 = 163000.00，差 2.91e-11。
- 場數：只打 1 場的 0 人；不足 10 場（定位中）0 人（0.0%）；已滿 10 場 326 人。

| 統計 | 最小 | P5 | P25 | 中位 | P75 | P95 | 最大 |
|---|---|---|---|---|---|---|---|
| 最終戰績分 | 372.4 | 425.8 | 462.5 | 496.1 | 538.8 | 587.9 | 627.4 |
| 每人已結算場數 | 14.0 | 16.0 | 17.0 | 18.0 | 19.0 | 36.0 | 58.0 |

平均 500.00、標準差 50.3。

**直方圖（每格 25 分；兩端含界外值）**

```
350–374 | █ 1
375–399 | ██ 4
400–424 | ██████ 11
425–449 | ██████████████████████ 40
450–474 | ██████████████████████████ 48
475–499 | ████████████████████████████████████████ 73
500–524 | ██████████████████████████ 47
525–549 | █████████████████████ 39
550–574 | ███████████████████ 34
575–599 | ████████████ 21
600–624 | ███ 6
625–649 | █ 2
650–674 |  0
675–699 |  0
```

**棄隊（從沒排陣容）的影響**：週統計列只在球隊有數據時才產生，所以沒有統計列＝該隊該週沒有任何打席或投球。有 22 支球隊（21 位玩家，其中 21 位在任何聯盟都沒有統計列）整季沒有任何統計列，涉及 316 場對戰（9.8%）；這些玩家最終戰績分平均 431.4、最低 372.4。見下方穩健性表「排除任一方當週沒有統計列的對戰」。

**暫定分數段各等級人數**

| 等級 | 分數段 | 全部玩家 | 已滿 10 場 |
|---|---|---|---|
| 青銅 | < 450 | 56（17.2%） | 56（17.2%） |
| 白銀 | 450–549 | 207（63.5%） | 207（63.5%） |
| 黃金 | 550–649 | 63（19.3%） | 63（19.3%） |
| 白金 | 650–749 | 0（0.0%） | 0（0.0%） |
| 鑽石 | ≥ 750 | 0（0.0%） | 0（0.0%） |

**以本季實際分布估計的分位數**（只有一季、人均約 18.0 場，分布還沒完全展開，僅供參考）：P10 436.9、P30 472.4、P70 527.5、P90 566.3、P97 595.0。

**穩健性檢查**（與主結果比較；差異以戰績分計）

| 變體 | 比較人數 | 最大差異 | 差 >1 分的人數 | 標準差 | P5 | P95 | 總和 |
|---|---|---|---|---|---|---|---|
| 主結果（週初分、K 取平均） | 326 | — | — | 50.3 | 425.8 | 587.9 | 163000.00 |
| K 取兩人較大者 | 326 | 3.913 | 71 | 50.6 | 424.2 | 588.3 | 163000.00 |
| 一場一場滾動（不用週初分） | 326 | 3.579 | 37 | 50.3 | 424.9 | 587.7 | 163000.00 |
| 只看勝負（S 不含類別比例） | 326 | 34.020 | 272 | 59.8 | 407.4 | 602.3 | 163000.00 |
| 排除任一方當週沒有統計列的對戰（共 316 場） | 304 | 99.591 | 62 | 46.1 | 430.4 | 581.5 | 152000.00 |
| 同批次內打亂處理順序（種子 1） | 326 | 0.000 | 0 | 50.3 | 425.8 | 587.9 | 163000.00 |
| 同批次內打亂處理順序（種子 2） | 326 | 0.000 | 0 | 50.3 | 425.8 | 587.9 | 163000.00 |
| 同批次內打亂處理順序（種子 3） | 326 | 0.000 | 0 | 50.3 | 425.8 | 587.9 | 163000.00 |

「比較人數」只計該變體仍有對戰的玩家（排除棄隊對戰後，棄隊玩家沒有對戰就不比較）。

## 5. 全站週表現 P 與實力分試算

**活躍隊判定**：該隊該週 `b_pa > 0` 或 `p_outs > 0`（有任何打席或投球出局）。只比類別制與 One Win 聯盟；比率類（打率、防禦率等）沒有打數／出局的隊伍視為中性。每個 (週起始日, 統計欄位, 先發格數分組) 為一個樣本池（分組原因見後面的「設定校正試算」），樣本數不足 8 視為中性（0.5）。P = 該隊所用類別的百分位平均（平手取平均名次，所以每個池平均恰為 0.5）。

- 類別制球隊週共 5541（全部都有數據：棄隊在統計表裡根本沒有列，已經在第 4 節說明，不在樣本池內）。
- 樣本池 3250 個，每池隊數：最小 1、P25 10、中位 20、P75 49、最大 114；樣本數不足的池 634 個（涉及 2844 筆類別評分）。類別評分共 102602 筆，其中視為中性 2934 筆（2.9%）。
- Fantasy Points 聯盟：814 個球隊週（40 位玩家，其中只打 Fantasy Points 而沒有類別制資料、因此沒有實力分的 37 人）不納入 P。

| 統計 | 最小 | P5 | P25 | 中位 | P75 | P95 | 最大 |
|---|---|---|---|---|---|---|---|
| 球隊週 P | 0.130 | 0.305 | 0.420 | 0.501 | 0.583 | 0.693 | 0.881 |
| 玩家實力分（近 4 週） | 456.9 | 474.8 | 489.8 | 501.3 | 512.7 | 527.4 | 543.8 |
| 實力分 − 戰績分（已滿 10 場） | -116.1 | -79.7 | -34.8 | -0.7 | 22.6 | 56.7 | 97.3 |
| 錨點拉回量 0.1 ×（實力分 − 戰績分） | -11.61 | -7.97 | -3.48 | -0.07 | 2.26 | 5.67 | 9.73 |

- 球隊週 P：平均 0.501、標準差 0.117。有實力分的玩家 268 人：平均 501.2、標準差 16.5（500 = 全站平均；樣本池只有有數據的隊伍，所以平均略高於 500 是預期，PR 4 仍要每週扣平均以守恆）。
- 戰績分與實力分都有的玩家 268 人（已滿 10 場）：Spearman 相關 **0.490**；差異平均 -4.9；錨點拉回量平均絕對值 3.29 分／週。
- **區分度（信度）**：268 位有 ≥ 8 個活躍球隊週的玩家，奇數週 vs 偶數週平均 P 的相關 r = 0.840，Spearman-Brown 校正後信度 0.913；前半季 vs 後半季相關 0.728。信度 ≥ 0.7 代表「個人平均 P 的差異多半是穩定的實力差，不是週間雜訊」。
- 效度：268 位玩家（≥ 8 場）季平均 P 與勝率的 Spearman 相關 0.510。勝負是跟聯盟內對手比，P 是跟全站比，所以只會中度相關，不會接近 1。

### 先發格數分組後再算 P（設定校正試算）

把樣本池再依聯盟先發格數分三組（≤ 16、17–18、≥ 19 格）比較，同組內才互比百分位：

| 指標 | 不分組 | 依先發格數分組 |
|---|---|---|
| 聯盟平均 P 與先發格數的 Spearman | 0.611 | 0.105 |
| 聯盟平均 P 標準差 | 0.056 | 0.046 |
| 球隊週 P 標準差 | 0.117 | 0.117 |
| 玩家實力分標準差 | 17.0 | 16.5 |
| 信度（Spearman-Brown） | 0.929 | 0.913 |
| 前半季 vs 後半季相關 | 0.762 | 0.728 |
| 實力分與戰績分 Spearman | 0.431 | 0.490 |
| 季平均 P 與勝率 Spearman | 0.446 | 0.510 |
| 樣本數不足的池 | 82 | 634 |
| 視為中性的類別評分 | 555／102602 | 2934／102602 |
| 每池隊數 中位 | 39 | 20 |

### 聯盟強度（僅觀察）

- 聯盟平均 P（不分組，54 個類別制聯盟）：最小 0.394、P25 0.478、中位 0.504、P75 0.531、最大 0.656；標準差 0.056。若各聯盟的球員池相同，平均 P 會很接近 0.5；純雜訊下標準差約 0.012，實際高出很多，代表聯盟之間有差異（但大半是設定造成，見下一項）。分組後標準差 0.046，仍高於雜訊，剩下的才可能是聯盟強度。
- **設定干擾檢查**：聯盟先發格數（排除 BN／Minor／IL）最小 10.0、中位 17.5、最大 24.0；不分組時聯盟平均 P 與先發格數的 Spearman 相關 **0.611**。依先發格數分三組的平均 P：10–16 格（18 盟）0.467、16–18 格（18 盟）0.513、19–24 格（18 盟）0.553。相關高代表 P 被「聯盟設定」而不是玩家實力推動，正式版必須先對設定做校正再算 P（上面的分組試算把相關降到 0.105）。
- 以下實力分與 LSI 都用「依先發格數分組」的 P。LSI（成員實力分平均，依成員數往 500 收縮）：最小 489.7、P25 497.1、中位 500.4、P75 504.6、最大 514.9；對應 K 倍率：最小 0.974、中位 1.001、最大 1.037。
- 對照：各聯盟成員的最終**戰績分**平均（純 Elo，只靠跨聯盟玩家串起來）：最小 478.4、中位 500.0、最大 530.1；標準差 9.0。

## 6. 結論與建議（人工撰寫，2026-12-28；重跑腳本請用 `--out` 另存，不要覆蓋這份）

### 6.1 可行性：可以做，資料夠

- 2026 賽季 60 個正式盟、3211 場已定案對戰、326 位玩家，全部都有勝負與類別比分，週統計也都取得到；測試盟 4 個已能用 `test_league` 排除。
- 同一個結束日的對戰多半對齊（22 個批次、中位 174 場），所以「同週用週初分」在這份資料上是成立的；只有少數延後開打的聯盟會自成一小批。
- 跨聯盟串接很薄：同時在多個聯盟的玩家只有 25 人（7.7%）。純 Elo 下各聯盟的成員戰績分平均只差 478～530（標準差 9），聯盟強弱基本分不出來，需要靠實力分這把全站共同的尺。

### 6.2 需要維護者決定的事（影響 PR 2 以後的設計）

1. **棄隊（整季沒有任何統計列的球隊）的對戰要不要計分。** 有 22 支球隊（21 位玩家）從沒排過陣容，牽涉 316 場對戰（9.8%）。這些場次不排除時，同聯盟玩家每週穩贏棄隊，戰績分會被灌高：排除這 316 場後，62 位玩家的戰績分差 > 1 分，最多差約 100 分。這不是「聯盟資格」，是「單場對戰是否有效」：建議規則 = 任一方當週沒有統計列（沒有任何打席或投球）的對戰不計分。這與先前討論的「不設資格門檻」不同，必須由維護者決定。
2. **等級分數段。** 一季乾跑後，戰績分範圍 372～627（標準差 50），**沒有任何人達 650，鑽石、白金在原本的分數段（650／750）上沒有人**。本季分位數：P10 437、P30 472、P70 528、P90 566、P97 595。以 25 分一格估算，若改成 青銅 < 450、白銀 450–524、黃金 525–574、白金 575–624、鑽石 ≥ 625，人數約為 56／168／73／27／2（17%／52%／22%／8%／0.6%）。這只是一季的分布（人均 18 場），回補後與第二季開打後分布會變寬，**分數段建議等 PR 5 回補完、看過分布再定**。
3. **LSI 倍率幾乎沒有作用。** 目前定義下 LSI 最小 489.7、最大 514.9，K 倍率只落在 0.974～1.037（約 ±3%），±25% 的上限完全碰不到。原因是成員實力分平均本身很窄（實力分標準差約 16.5），又被聯盟人數收縮。要不要保留這個倍率、或放大它的換算（例如除以 100 而不是 400），要在 PR 4 用回補資料評估。另外 LSI 對同一場對戰的預期勝率沒有影響（雙方抵消），只影響 K。
4. **Fantasy Points 聯盟（6 盟、42 隊、40 位玩家）不納入 P。** 各聯盟權重不同，積分不能跨盟比。其中 37 位玩家沒有任何類別制資料，這些人沒有實力分：建議沒有實力分的人當週錨點拉回量為 0（再做「扣掉平均」時只對有實力分的人算）。
5. **P 必須先對聯盟設定校正。** 先發格數（排除 BN／Minor／IL）從 10 到 24 格不等，聯盟平均 P 與先發格數的 Spearman 相關 0.611：格數多的聯盟累計數據本來就高，會被誤當成「強聯盟」。依先發格數分三組（≤ 16、17–18、≥ 19）後相關降到 0.105，同時實力分與戰績分的相關由 0.431 升到 0.490、季平均 P 與勝率的相關由 0.446 升到 0.510，信度仍有 0.913。代價是樣本池變小（中位 20 隊，樣本不足而視為中性的評分由 0.5% 增加到 2.9%）。PR 4 建議採用分組；是否需要更細的校正（例如每格平均）可再評估。
6. **結算時機：不要在 `end_date` 當天就結算。** `update_matchup_scores` 會在對戰結束後 7 天內持續重算（涵蓋補登／修正的數據），勝負在這段期間可能改變。建議對戰結束後第 8 天以後才結算，或歷史表記錄當時的 `winner_manager_id`／比分，結果變動時要能重算；歷史表對 matchup 唯一，要設計成可更新同一列。
7. **續聯盟不會繼承測試標記。** 見第 3 節：程式沒有任何地方複製 `test_league`，目前續開的 TEST0117 是手動補標。建議在建立續開聯盟時同步標記（`src/app/api/league-settings/route.js` 寫入 `renewed_from` 後），或加資料庫觸發器；結算函式也可以沿 `renewed_from` 鏈雙重檢查。這個修正要在 PR 3（結算函式）之前或同一個 PR 做。

### 6.3 其他觀察（供 PR 2–4 調參參考）

- **定位期在歷史資料上沒有被考驗**：這一季每位玩家至少已有 14 場，所以 K = 36 只影響他們最前面的 10 場，最終分布與「K 取兩人平均／較大者」差異不大（最大 3.9 分）；真正會讓分布變的是 S 是否含類別比例（只看勝負時標準差 59.8，範圍變寬、最大差 34 分）。
- **週初結算 vs 滾動**：最大差 3.6 分、37 人 > 1 分，影響不大但確實存在；處理順序打亂（3 組種子）結果完全相同。
- **實力分的範圍比戰績分窄很多**（標準差 16.5 對 50）：近 4 週加上 `n/(n+4)` 收縮讓實力分只剩未收縮值的約一半。個人平均 P 的信度 0.91，代表信號很穩，可以考慮拉長視窗（例如近 8 週）或降低收縮（prior 2）；這要在 PR 4 用錨點拉回的重播來比較。
- **錨點拉回（λ = 0.1）**：已滿 10 場玩家的「實力分 − 戰績分」P5～P95 為 −80～+57，拉回量平均絕對值 3.3 分／週，約為單場對戰 Elo 變動（約 ±10）的三分之一，量級合理；長期會把戰績分往窄範圍的實力分壓縮，需要在 PR 4 重播整季、比較 λ = 0.05／0.1／0.2 對等級分布的影響。
- **One Win 的平手類別數**（`tie_categories_count` 固定 0）要重算；封存聯盟有 `archived_matchup_categories` 明細，新賽季沒有，正式結算函式要從 `league_matchups` 與週統計自己算類別比例。

### 6.4 對後續 PR 的影響

| PR | 這份報告帶來的調整 |
|---|---|
| PR 2 純函式 | 公式照 issue 不用變；補一個「任一方沒有統計列 → 不計分」的判斷函式（等維護者決定第 1 項）；K 取平均或較大者差異很小，先用平均。 |
| PR 3 資料表與結算 | 結算延後到對戰結束第 8 天以後（第 6 項）；排除 `test_league` 並沿 `renewed_from` 檢查；先修好續聯盟標記繼承（第 7 項）。 |
| PR 4 實力分與 LSI | P 依先發格數分組；FP 聯盟與無實力分的人錨點量為 0；重新評估 LSI 倍率換算、視窗長度、收縮與 λ。 |
| PR 5 回補 | 以這份報告的乾跑為基準比對；分數段在回補完成、看過分布後定案。 |
