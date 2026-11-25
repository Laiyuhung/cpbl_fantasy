# CPBL Fantasy 進度清單

記錄已完成與待處理的項目。功能規劃的待辦另見 [TODO.md](TODO.md)。

最後更新：2026-11-19

---

## 已完成

### 本機開發環境
- [x] `.env.local` 的 Supabase 網址拼錯（本機連不上資料庫的原因），已修正
- [x] `.env.local.example` 列出實際需要的五個環境變數
- [x] `node_modules`、`.next` 被 OneDrive 變成雲端佔位檔導致無法啟動，已重裝

### 登入／註冊／密碼相關頁面
- [x] 登入、註冊、忘記密碼、設定新密碼、信箱驗證五頁全面改為繁體中文
- [x] 新版面：深色底＋青色主色，取代原本的紫色漸層
- [x] 深色／淺色主題切換（右上角按鈕，記在瀏覽器）
- [x] 手機版排版
- [x] 輸入框按 Enter 等同按下送出按鈕
- [x] 送出時按鈕顯示轉圈並鎖住，避免重複送出
- [x] 登入後跳轉首頁直接顯示已登入狀態，不需重新整理
- [x] 提示訊息重新設計（滑入動畫、倒數進度條），並修正位置偏移
- [x] 共用元件：`AuthShell`（外框）、`AuthToast`（提示）、`ResendVerification`（重寄驗證信）

### 臨時密碼流程
- [x] 用臨時密碼登入後會停在「設定新密碼」頁，改完才進首頁（原本會直接跳過）
- [x] 新密碼不可與目前密碼相同

### 驗證信與寄信
- [x] 重寄驗證信：登入頁、註冊成功畫面、驗證連結過期頁都可以重寄，按下後 60 秒冷卻
- [x] 註冊成功畫面不再 5 秒自動跳走（會來不及按重寄）
- [x] 忘記密碼、註冊成功畫面提醒「信件可能在垃圾郵件匣」
- [x] 每個帳號每天最多 5 封系統信（驗證信＋密碼重設信合併計算）；忘記密碼原本沒有上限
- [x] 移除每日 350 個帳號的註冊上限
- [x] 三種信件（信箱驗證、密碼重設、通用通知）重新設計版型並改為中文

### 帳號安全
- [x] 登入身分加上伺服器簽章（`session` cookie），手動偽造 `user_id` cookie 無法冒充他人
- [x] 所有 API 統一用 `src/lib/auth.js` 判斷「現在登入的是誰」
  - [x] 31 支原本自己讀 cookie 的 API
  - [x] 43 處原本相信請求內容裡 ID 的地方（交易、waiver、觀察名單、新增／釋出、陣容、選秀、個人資料等）
- [x] 聯盟管理 API 補上權限檢查（原本任何人都能操作任何聯盟）：修改設定、權重、重設選秀時間、刪除聯盟、踢成員
- [x] `/api/change-password` 原本可以改別人的密碼，已修正
- [x] `/api/email` 原本不用登入就能用站方信箱寄信，改為限管理員
- [x] 登入 cookie 加上 `secure`（正式環境只走 HTTPS）與 `sameSite`
- [x] 臨時密碼改用密碼學安全的亂數產生

### 介面改版（左側導覽列／角色名稱／總覽頁）
- [x] 導覽列移到左側（桌面固定側邊欄、手機抽屜），目前聯盟自動展開並反白所在子頁
- [x] 角色名稱改為：管理員／共同管理員／玩家（資料庫值不變，統一由 `src/lib/roles.js` 轉換）
- [x] 中職賽程的「今天」按鈕移進日曆彈窗（「回到今天」）
- [x] 聯盟總覽頁重新設計（`src/components/overview/`）：頁首、對戰、排行、動態、選秀面板、成員、賽程
- [x] 快照圖集每張加上擷取時間與距今多久（超過 6 小時標示琥珀色）
- [x] 活動紀錄「來自自由球員」改為「來自 FA」；側邊欄可收合成窄欄（記在瀏覽器）；各聯盟頁的載入畫面統一為青色 PageLoader
- [x] 建立聯盟、編輯聯盟設定頁重新設計（共用 src/components/leagueForm/，存入資料庫的內容不變）；兩頁原本的「畫面更新無限循環」bug 一併修掉
- [x] 建立聯盟額度改用帳本表 league_quota_ledger（supabase/migrations/20261117_league_quota_ledger.sql，已套用）：可查明細、建立失敗會退回、同時送出不會重複扣
- [x] 玩家每日陣容：沒放球員的先發格顯示 Empty（同 /roster），球員列改成卡片（守位、頭像、姓名、球隊、標籤、數據）
- [x] /roster 頁重新設計（頁首、工具列、當天合計、打者／投手卡片列、各視窗中文化，深淺色皆可）；頭像改用 PlayerAvatar（遵守後台照片開關，不顯示時用姓氏＋球隊色）
- [x] /roster 載入優化：roster-bootstrap 加 `?slim=1`（292KB → 約 34KB）、`?date=` 可指定日期；位置／狀態表只查陣容內球員；週 IP 查詢改平行；layout 預先載入 bootstrap（不再等權限檢查）；每日數據請求共用（切日 4 次 → 2 次）
- [x] /roster 修 bug：交易鎖定（進行中交易的球員不能 Drop）原本永遠是空的，改直接讀 pending_trade；移除怪寫法 `get headers()` 與頁面自己的照片請求；球員詳細視窗不會因為呼叫端每次傳新物件而重設分頁
- [x] 球員詳細視窗重新設計並加速：新 API `/api/league/[leagueId]/player-detail` 一次回傳設定＋數據＋名次＋近期比賽（原本 4 支 API，其中名次要抓 8 次完整排行榜），名次在伺服器快取 2 分鐘（`src/lib/playerRanks.js`，同分並列、斷線自動重試），視窗端快取 45 秒、載入時顯示骨架畫面
- [x] /players 球員頁重新設計：貼頂篩選列、桌面表格（動作＋球員兩欄固定）、手機卡片＋排序選單、一次只畫 50 位（「顯示更多」）、頭像改用 `PlayerAvatar`（遵守後台照片開關，不顯示時用姓氏＋球隊色，且只解析畫面上的球員）、加入／放棄／已達上限／交易／守位資格視窗全部中文＋新風格、滑鼠移到球員名稱就預取詳細視窗資料；送出的資料與邏輯不變
- [x] /players 加速：`/rankings` 改用 `src/lib/playerRanks.js`（伺服器快取 2 分鐘＋分頁＋斷線重試，同分名次並列）、打者／投手統計彙總 API 快取 60 秒（`src/lib/statsSummary.js`）、`/api/playerslist` 查詢改平行並快取 15 秒（新增球員會清快取）、`players-bootstrap` 三批請求合成一批，並修正 `startingStatus` 一直是 null（欄位取錯位置，前端因此多打一次）
- [x] 圖例（Legend）、Waiver 申請、交易、移動球員視窗重新設計並中文化（共用 `src/components/ModalShell.js`：portal、Esc 關閉、手機從下方升起）；圖例內容對照系統現況重寫，並列出統一的計算型數據格式與各數據的中文名稱
- [x] 其餘頁面改版（新風格＋繁體中文，行為不變）：加入聯盟、公開聯盟、個人資料、公告、維護頁、根頁面載入畫面；日期選擇器改青色／中文／跟隨主題
- [x] 選秀時間線（DraftTimeline／DraftTimelineInline）拿掉寫死的「~ 4/20」截止，改顯示今天起所有已排選秀時間
- [x] 計算型數據全站統一格式（`src/lib/statDisplayFormat.js`）：AVG/OBP/SLG/OPS/OBPA/WIN% → .333（3 位、省略開頭 0）；ERA/WHIP/K/9/BB/9/H/9/K/BB/FP → 2 位；IP → 9.1（局.出局數）。後台的 league-monitor（對戰、陣容）、stats-entry、stats-verify、playoff-schedule 的 WIN% 也改用共用函式
- [x] 選秀室（/draft）重新設計與中文化（只改畫面，選秀流程與寫入內容不變）：新版倒數與順位列、球員池（桌面表格／手機卡片、顯示更多）、右側面板、陣容指定與聯盟陣容；頭像改用 PlayerAvatar（照片開關對選秀室也有效）、計算型數據改用共用格式；載入加速：6 支初始請求同時發出、聯盟 layout 對選秀頁改用輕量成員檢查、`draft/roster` GET 只查已指定球員的位置（到第一列球員出現約 13–15 秒 → 約 2.9 秒，dev 模式）
- [x] 對戰、紀錄、聯盟設定三頁重新設計並中文化（含權限管理、轉移隊伍、鎖定隊伍、刪除／退出聯盟等視窗，確認用的英文句子維持原樣）；計算型數據全站統一格式（AVG/OBP/SLG/OPS/OBPA/WIN% 為 .333、ERA/WHIP/K/9 等為 3.45、IP 為 9.1）
- [x] 速度：對戰頁首次載入從「兩段先後請求」改成一次（頁面 783ms → 327ms），對戰 API 內部查詢改為同時進行（621ms → 256ms）；聯盟設定頁的設定與成員資料改同時抓、選秀順位的守位只查有選到的球員、移除多餘的照片請求
- [x] 修正：側欄收合的動畫原本每次載入都會讓內容從左邊滑進來，改成只有按收合鈕時才有動畫
- [x] 全站淺色統一成登入頁風格：頁面底色改 slate-100，加青色光暈＋淡格線全站背景（guard.js）；側邊欄與手機頂部列有淺色版；league layout 改透明並用共用狀態畫面；總覽頁兩個深色面板改成不透明；交易視窗抽成共用 `TradeProposalDialog`（總覽頁與玩家每日陣容共用）；新增全站 `loading.js` 路由載入畫面
- [x] 後台（上）10 頁改成登入頁淺色風格並中文化：後台首頁、公告、維護、玩家帳號監控、球員管理、中職賽程、中職升降登錄、最終排名、先發名單、季後賽賽程核准（拿掉整頁底色與紫色、深淺色皆可；只改畫面，API 與寫入內容沒動）
- [x] 後台（聯盟監控五頁、成績登錄、成績核對、資料登錄工具）改成登入頁淺色風格（深淺色並存、青色主色）並中文化；聯盟監控共用 layout 重寫；計算型數據一律走共用格式
- [x] 選秀「即時推送＋伺服器計時」程式已完成（網站端會自動偵測資料庫有沒有新函式，沒有就維持舊流程）：選秀頁訂閱 draft_picks／league_statuses 的 WebSocket 變動、收到就重抓狀態、輪詢降為備援；`/draft/state` 改呼叫資料庫的 `draft_tick_league`
- [ ] **待執行（需要你確認）**：`supabase/migrations/20261118_draft_realtime_and_autopick.sql`（新增 draft_room_state 表、自動選秀函式、每 10 秒的 `draft-tick` 排程、把 draft_picks／league_statuses 加進即時發布清單）。已用「交易＋回滾」完整測試通過；套用後可跑 `scratchpad/dbtools/draft-realtime-e2e.js` 驗證推送與排程
- [x] **RLS 資安修正的程式端已完成**：後端 88 個檔案全部改用 service role（不再用公開金鑰查資料）；前端 5 處直接查資料庫改走新 API（`schedule-dates`、`draft-order`、`draft-picks`、`playoff-matchups`、`admin/leagues/[id]/members`）；`auth.js` 新增 `requireLeagueMember`、`requireSiteAdmin`
- [ ] **待執行（嚴重！需要你確認並依序做）**：資料庫 48 張表只有 1 張開 RLS，公開金鑰能讀寫全部資料（含 managers 的 email／密碼雜湊／驗證 token、付款紀錄）。步驟：① 先部署新版網站程式 → ② 執行 `supabase/migrations/20261119_rls_hardening.sql`（已用交易＋回滾測過各角色權限）→ ③ 用網站逛一輪確認；出問題立刻執行 `20261119_rls_hardening_rollback.sql`
- [ ] 資安後續：資料庫密碼雜湊（bcrypt）曾可被公開讀取，建議評估強制重設密碼；更換曾暴露的金鑰
- [x] 使用者寫入／敏感資料類 API 補上身分檢查（資料庫鎖起來後 API 是唯一入口）：`lib/auth.js` 新增 `requireLeagueMember`（聯盟成員或網站管理員）；聯盟內部讀取（roster、weekly-ip、standings、matchups、matchups/stats、matchups/player-stats、record-book、transactions、final-standings、draft/state、acquisitions、acquisitions/bulk）需登入且為成員；`trade/add`、舊版 `waiver` 驗證發起人／manager 為登入者；沒有呼叫端的舊路由（managers、managers/update、transaction/load、waiver/cancel_waiver、waiver/swap_priority、playerslist POST）限網站管理員；`players-bootstrap` 轉呼叫 roster／acquisitions 時轉送登入 cookie
- [ ] 公開流程的帳號洩漏（見回報）：login 在驗密碼前就回「請先完成信箱驗證」、forgot-password／resend-verification／register 會告知帳號是否存在、forgot-password 任何人只要知道 email 就能把對方密碼重設成臨時密碼
- [x] 端對端實測腳本（真的測試帳號，64 項全過，測完自動清除）：`scratchpad/dbtools/e2e-real-accounts.js`。涵蓋登入／信箱驗證、額度扣除與帳本、建立／加入／修改／退出／刪除聯盟、聯盟資料的存取權限（成員／非成員／訪客）、冒用他人身分、後台與資料登錄 API 的擋法、偽造 cookie
- [ ] 資安待辦：login／forgot-password／resend-verification／register 會洩漏「這個 email 有沒有註冊」；forgot-password 任何人知道 email 就能把對方密碼重設成臨時密碼（可被騷擾）。建議改成統一回應＋寄「重設連結」＋加頻率限制
- [x] 刪除了 `/create_league/special`（特別賽季建立聯盟頁，沒有任何連結指向它，在 dev server 反覆編譯卡死）；備份在 scratchpad/bak/create-special-page.deleted.js，要恢復只要建一個傳入不同開始計分日選項的外殼即可
- [x] RLS 已在資料庫套用（48 張表全開、公開金鑰已無法讀取 managers）。本機以真實 RLS 狀態完整重測：端對端 75 項全過、全站頁面煙霧測試與快照全數正常
- [ ] 🚨 **正式站目前登入是壞的**：正式站仍跑舊版程式（新 API 都是 404），舊程式用公開金鑰查資料被 RLS 擋下。必須「部署新版程式」；來不及的話先執行 `supabase/migrations/20261119_rls_hardening_rollback.sql` 讓網站恢復，部署完再重新執行 `20261119_rls_hardening.sql`
- [x] 忘記密碼改成「寄重設連結、本人自己設定新密碼」（新增 `/reset-password` 頁與 API；舊版會立刻改掉對方密碼）；login／forgot-password／resend-verification 回應不再洩漏「這個信箱有沒有註冊」；修好資料登錄工具兩個壞掉的請求（補 `/api/rewards/managers`、`pitcher_violation` 資料表不存在時回空清單）
- [x] 維護模式真正生效（原本程式把它整個停用了，改資料庫旗標也沒用）：`src/middleware.js` 在 `under_maintenance` 為 true 時，非管理員頁面導向 /maintenance、API 回 503（登入頁與登入 API 開放）；新增 `/api/admin/maintenance` 與後台開關頁；15 項實測全過。**目前資料庫旗標已設為 true，部署新版後才會生效；關閉：後台 /admin/maintenance，或 SQL `update system_settings set value_bool=false where key='under_maintenance'`**
- [ ] 尚未改版：球員、陣容、對戰、紀錄頁、聯盟設定、建立／編輯聯盟、交易視窗、每日陣容、球員詳情視窗

### Next.js 15 相容性
- [x] `cookies()` 改為 `await cookies()`
- [x] 動態路由的 `params` 改為 `await params`（29 個檔案、40 處）
- [x] `middleware.js` 搬到 `src/`（放在專案根目錄不會被載入）

### 陣容（Roster）
- [x] 修正：先排未來某天的守位、再改今天，未來日期會出現兩人擠同一個守位
  - 規則：任何異動（移動、新增、釋出）之後，那一天的完整陣容會覆蓋到之後每一天
  - 實作在 `src/lib/rosterSync.js`，移動、新增、釋出、新增並釋出四支 API 都會呼叫
- [x] 新增／釋出球員後，今天以後每一天的守位一併同步
- [x] 讀取陣容 API 加速（本機實測 1735 → 424 毫秒，回傳內容不變）
- [x] 移動球員 API 加速（本機實測約 1800 → 850 毫秒）
- [x] 新增球員時的日期計算改用台灣時區工具（原寫法在非 UTC 伺服器會算成前一天）

### NA 格統一命名（程式碼部分）
- [x] 「放非一軍球員」的格位統一叫 `NA`（原本聯盟設定叫 `Minor`、陣容資料叫 `NA`，兩邊對不上）
- [x] 共用定義在 `src/lib/rosterSlots.js`：舊資料的 `Minor` 讀取時自動當成 `NA`，所以舊聯盟不用改資料
- [x] 後端 13 處改用共用函式（設定存取、移動、新增／釋出、選秀輪數、交易、各 bootstrap API）
- [x] 前端：建立聯盟、特別建立、編輯設定三頁改名，並在格位設定下方加上 NA 格說明；聯盟設定頁顯示說明；選秀頁、移動視窗、球員頁一併改用共用判斷

### 首頁（/home）
- [x] 改成與登入頁同一套風格，全面繁體中文
- [x] 重新設計：主視覺面板（訪客是歡迎＋註冊，登入後是個人數據）、聯盟改成計分板式卡片、社群連結卡片
- [x] 支援深／淺色；主題邏輯抽成全站共用（`src/lib/theme.js`），切換鈕放進導覽列
- [x] 手機版排版
- [x] 中職賽程元件、公告橫幅同步改版；賽程元件在聯盟頁維持深色（`forceDark`）

### 選秀室與各頁面全面演示後的修正（2026-11-19）
- [x] 選秀室：數據區間選單與預選排名、選秀結果（輪次格子／輪次列表／球隊列表）、系統連線狀態徽章、上線狀態、陣容自動排位（放不下的都放板凳）
- [x] 選秀第 1 順位時限一律校正為「目前開始時間＋每順位時間」（選秀時間被改過時舊時限會留著）
- [x] 個人資料頁輸入框每打一字就失焦（元件定義在頁面元件裡面）
- [x] 變更密碼 API 補上 6 字元下限；個人資料相關 API 與數個常見錯誤訊息改成中文
- [x] 編輯聯盟設定：賽季中鎖定原本比對 `in-season`，資料庫實際存 `in season`，等於沒鎖；已修正，並在 API 端也擋住（賽季中／已結束只允許改聯盟名稱，不再重建賽程）
- [x] 積分制項目權重必須在 -10～10：建立頁補上檢查，API 端也補上
- [x] `/api/schedule/*` 讀的是不存在的 `cpbl_schedule` 資料表（實際為 `cpbl_schedule_2026`），改正；資料登錄頁的「載入賽程」原本回 500
- [x] 信箱驗證頁在開發模式下 StrictMode 會送兩次請求而蓋掉成功畫面，改成同一個 token 只送一次
- [x] 各頁面的演示影片與驗證：`demo-media/pages/`（已被 .gitignore，不會推上 GitHub）

---

## 待處理／已知問題

### 演示時發現、尚未處理
- [ ] 建立與編輯聯盟頁的日期選項寫死在 2026 年 3～4 月，現在已過期：建立聯盟一定被擋、編輯舊聯盟連改名稱都存不了（沒有可用的明年賽季日期，需要你提供 2027 賽季日曆）
- [ ] 變更密碼後其他裝置已登入的狀態不會失效（session 是無狀態簽章 cookie；頁面文字已改成如實說明）。要做到需要在 session 加版本號並每次比對，會多一次資料庫查詢
- [ ] 同一位球員重複送出 Waiver 申請，結果不一致（有時 200 寫入兩筆、有時 400）；Add 成功後頁首「Add 計數」有一次沒有即時更新（只在自建測試聯盟看到，尚未查明）
- [ ] 聯盟設定頁改角色後的「權限已更新」提示有時沒出現（推測被暱稱提示的計時器提早關掉）；站內管理員非成員檢視聯盟設定時身分被顯示成「玩家」；聯盟監控列表的「賽程」連結點進去分頁名稱叫「對戰」
- [ ] 大量 API 錯誤訊息仍是英文（這次只改了個人資料、改密碼、加入聯盟、幾個通用錯誤）

### 資料庫（2026-11-16 盤點，原始碼存於 `supabase/dump/`）
- [ ] **待你執行**：`supabase/migrations/20261116_na_slot_and_roster_slim.sql`（修正 waiver 的 NA 格 bug、移除兩個多餘索引、清排程紀錄），執行完再單獨執行 `20261116_roster_vacuum.sql` 回收空間
- [ ] **資料庫 761 MB，超過免費方案 500 MB 上限**：`league_roster_positions` 一張表 596 MB，其中資料本體只有 171 MB、**索引佔 425 MB**（6 個索引，其中 2 個多餘）；`cron.job_run_details` 排程紀錄 62 MB
- [ ] 即使執行上面的 SQL，預估仍約 500～530 MB，在上限邊緣；還需要處理已結束聯盟的每日陣容資料（62 個聯盟佔 126 萬筆），或升級方案
- [ ] `league_roster_positions` 存取方式進一步優化：每份陣容裡跟前一天不同的只有 21%，若改成只存「有變動的日子」可省約 79% 資料，但所有讀寫的 API 與資料庫函式都要重寫，需另外規劃
- [ ] `process_daily_waivers` 的 NA 格數 bug：程式碼端已處理，資料庫函式的修正在上面那份 SQL 裡（尚未執行）；另外它的「活躍名單上限」把 Minor 格也算進去，同一份 SQL 一併修正
- [ ] `clear_unclaimed_waivers_to_fa` 每晚排了 4 次（台灣時間 01:00、02:00、02:15、02:30），確認是否刻意
- [ ] 排程 `update-league-status-every-5-mins` 名稱寫 5 分鐘，實際是每 30 分鐘
- [ ] 模擬時鐘（讓測試聯盟可以快轉跑完整季）：設計待確認

### 需要你決定或手動處理
- [ ] 部署後所有使用者需要重新登入一次（舊的登入沒有簽章）
- [ ] 更換曾經在對話中出現過的密鑰：Supabase service role key、Gmail 應用程式密碼、個人帳號密碼
- [ ] Vercel 上的 `CRON_SECRET` 環境變數沒有任何程式在用，可以刪除
- [ ] 專案放在 OneDrive 內會反覆出現檔案佔位、熱更新失效的問題，建議搬到 OneDrive 以外的資料夾
- [ ] 是否要設定獨立的 `SESSION_SECRET`（目前借用 service role key 當簽章密鑰，可以運作）
- [ ] **選秀結束後的正式陣容沒有套用選秀頁的自動排位**：選秀頁（`draft/roster`，`src/lib/draftAutoLayout.js`）現在會把選到的球員自動排成「盡量先發、放不下才 BN」，但選秀結束 15 分鐘後，資料庫函式 `update_league_lifecycle`（E 段）仍把所有人的球員一律寫成 `BN`，所以正式陣容全是板凳，玩家得自己去陣容頁按 Start Active。要不要把同一套排位帶進正式陣容（需改該資料庫函式，或在選秀結束時另外寫入）待決定

### 尚未驗證
- [ ] 在球季進行中的聯盟實際測試新增／釋出球員後的陣容同步（測試聯盟已結束，新增不會產生陣容資料，這段只用模擬資料驗證過同步邏輯）
- [ ] 在真實聯盟實際執行交易、修改聯盟設定等寫入操作（目前只驗證過身分檢查那一層）
- [ ] 交易成立、waiver 結算後的陣容寫入不在這個專案的 API 裡，未確認是否也需要呼叫陣容同步

### 尚未處理
- [ ] 聊天元件呼叫的 `/api/league-chat` 不存在，聊天功能目前無法使用
- [ ] 球員照片隱私功能（`src/middleware.js` 的 `handlePhotoPrivacy`）從未生效過，目前刻意維持停用
- [ ] 陣容頁初始載入（`roster-bootstrap`）仍要 1.4～2 秒，球員頁（`players-bootstrap`）原本 3～6 秒，改後暖機約 1.3～2.2 秒（本機實測；其中每個子請求已接近資料庫往返下限約 0.15～0.4 秒）
- [ ] 持有率快取目前只套用在陣容相關的兩支 API，另外三支（聯盟總覽、管理員異動紀錄，以及球員列表只有 15 秒整體快取）
- [ ] 導覽列文字仍是英文（Taiwan Time、Login、LEAGUES 等），配色維持深藍，不隨淺色模式變化
- [ ] 聯盟相關頁面仍是英文與舊的紫色配色，也不支援淺色模式
- [ ] 舊版資料結構的 API 已無前端使用，可考慮移除：`watched/load`、`watched/insertOrRemove`、`waiver/*`、`transaction/*`、`trade/load`、`trade/modify`、`trade/add`、`check_trade_impact`、`managers/update`、`managers/detail`
- [ ] 部分管理員資料輸入 API 沒有任何身分檢查：`batting-insert`、`pitching-insert`、`bulk-insert`、`movement-insert`、`schedule/edit`、`pitcher_violation`、`admin/cpbl-schedule`、`admin/starting-lineup`、`admin/starting-pitcher`、`admin/stats-*`
