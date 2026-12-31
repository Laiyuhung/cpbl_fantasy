// 後台「排程健康」頁每個排程的說明（名稱 → 白話功能、執行時間、失敗時的影響）。
// 排程本身定義在資料庫（pg_cron）；這裡只是給管理員看的文字。新增排程時請一併補一筆，沒補的排程頁面會顯示「尚未補說明」。
// 時間一律是台灣時間（資料庫的 cron 表示法是 UTC，差 8 小時）。

export const CRON_GROUPS = [
  { key: 'live', label: '即時比賽資料' },
  { key: 'matchup', label: '對戰與排名' },
  { key: 'league', label: '聯盟營運' },
  { key: 'notify', label: '通知' },
  { key: 'cleanup', label: '資料清理' },
]

export const CRON_JOB_INFO = {
  'cpbl-live-tick': {
    group: 'live', title: '即時比賽同步', when: '每分鐘',
    what: '每分鐘由資料庫判斷現在有沒有比賽進行或即將開打，有才呼叫網站抓即時比數與 box score（含賽後 30 分鐘的更正窗口）；沒有比賽的時段完全不會呼叫網站。後台「即時同步」總開關關閉，或官網封鎖而暫停時，排程仍會顯示成功，但不會抓資料。',
    ifFails: '比賽中的即時數據停止更新，而且不會自動補回，需到後台手動補抓。',
  },
  'cpbl-trans-tick': {
    group: 'live', title: '升降登錄自動抓取', when: '每分鐘（實際依窗口與間隔）',
    what: '在各場比賽開賽前的窗口內，依設定的間隔呼叫網站抓中職官方升降登錄，開關關閉或不在窗口內時不會呼叫。',
    ifFails: '球員一軍／二軍狀態不會自動更新，需要到後台手動處理。',
  },
  'matchup-rollover': {
    group: 'matchup', title: '對戰換日結算', when: '每天 00:02',
    what: '台灣日期換日後，把上一週的對戰定案（含局數不足判定）並刷新排名。函式自己回報的失敗（ok:false）會另外記錄，所以即使 pg_cron 顯示成功也會標成失敗。',
    ifFails: '上週對戰晚一點才結算；每小時的「對戰比分更新」會當保險補上。',
  },
  'update-matchup-scores-job': {
    group: 'matchup', title: '對戰比分更新', when: '每小時整點',
    what: '重新計算所有進行中對戰的比分。是換日結算與登錄頁背景呼叫之外的保險，只花約 0.2 秒。',
    ifFails: '比分可能最多晚一小時更新（其他路徑仍會觸發）。',
  },
  'refresh-league-standings': {
    group: 'matchup', title: '戰績排名刷新', when: '每小時 :10、:25、:40、:55',
    what: '刷新聯盟總覽用的兩個排名檢視（例行賽排名與含即時比分的排名）。',
    ifFails: '戰績表顯示的排名可能是舊的。',
  },
  'daily-standings-and-eligibility-refresh': {
    group: 'matchup', title: '每日排名與資格刷新', when: '每天 00:30',
    what: '每天刷新三個資料檢視：打者位置資格（v_batter_positions）、投手位置資格（v_pitcher_positions）與聯盟排名（mv_league_standings），讓新的一天用最新的資料。',
    ifFails: '球員的位置資格會停在前一天；排名另有每小時的「戰績排名刷新」與換日結算會刷新，影響較小。',
  },
  'rating-settle': {
    group: 'matchup', title: '玩家戰績分結算', when: '每天 01:10',
    what: '對戰結束隔天起，把已定案的對戰算成玩家戰績分（新帳號 500，Elo 計法）：同一天結束的對戰一律用該日之前的分數，棄隊的對戰照常計分，測試聯盟不計。每次都整批重放並和已存結果比對，某場分數在 7 天內被修正時，會從那一週起自動重算。資料庫只負責每天呼叫一次網站，結算寫入成功後，會替有新結算日的玩家各發一則站內通知（系統種類，每人每個結算日一則，重跑不重複；通知失敗不影響結算，只記在執行紀錄）。總開關 rating_enabled 預設關閉（2027 賽季前不結算），關閉時只會記一筆「沒有結算」。',
    ifFails: '戰績分晚一天更新；結算是整批重放、可重複執行，下一天會自動補齊，不會重複加分。',
  },
  'playoff-cycle': {
    group: 'league', title: '季後賽推進', when: '每 2 小時（:05）',
    what: '掃過賽季中與季後賽中的聯盟：確定種子、產生季後賽與排名賽對戰、處理淘汰與結束；沒有季後賽的聯盟也在這裡判斷賽季是否結束。',
    ifFails: '季後賽對戰與聯盟結束的判定延後，下一輪（2 小時後）會再補上。',
  },
  'update-league-status-every-minute': {
    group: 'league', title: '聯盟狀態更新', when: '每分鐘',
    what: '推進每個聯盟的狀態。選秀開始前 30 分鐘：選秀前 → 選秀中（要有選秀順序），選秀室也在這時開放。選秀結束後：把選中的球員寫進名單、其餘球員設為 Waiver 並設定解凍日、建立陣容位置、產生整季對戰賽程（循環賽），再轉成選秀後／賽季前。到了開始計分日（台灣日期）：轉成賽季中。季後賽與結束的轉換不是看日期：季後賽種子出現（由「季後賽推進」寫入）才轉季後賽，全員都被淘汰才轉已結束。',
    ifFails: '選秀結果不會進名單、賽程不會產生，聯盟會停在選秀階段；開始計分、季後賽與結束的轉換也會延後。',
  },
  'waiver-cycle': {
    group: 'league', title: 'Waiver 處理', when: '每 10 分鐘',
    what: '處理解凍日為台灣今天的待處理 waiver 申請（所有輪次一次跑完）；台灣時間 01:00 之後，才把解凍日已到、而且沒人申請的 Waiver 球員放回自由球員。',
    ifFails: '申請會停在待處理，下一輪（10 分鐘後）會再處理。',
  },
  'trade-cycle': {
    group: 'league', title: '交易處理', when: '每 5 分鐘',
    what: '先取消已過期的交易（超過交易大限或賽季結束），再履行雙方都已接受的交易。',
    ifFails: '已接受的交易晚一點才生效。',
  },
  'draft-tick': {
    group: 'league', title: '選秀推進', when: '每 10 秒',
    what: '掃過所有進行中的選秀，各推進一步：逾時自動選秀、換下一位玩家。',
    ifFails: '逾時不會自動選秀；輪到的人仍可手動選，但沒人選就會一直停在那一順位。',
  },
  'draft-maintenance': {
    group: 'league', title: '選秀維護', when: '每 30 分鐘',
    what: '重置失敗的選秀（開始超過一段時間仍沒人選），並為 12 小時內要開始的選秀產生選秀順序。',
    ifFails: '失敗的選秀不會自動重置；即將開始的選秀可能還沒有順序。',
  },
  'offline-draft-reminders': {
    group: 'league', title: '手動登錄選秀提醒', when: '每天 09:00',
    what: '選秀方式是「手動登錄」、還沒送出選秀結果的聯盟，在登錄期限前 3 天、前 1 天、當天，以及期限過後第 2、4、6 天提醒管理員與共同管理員；開始計分日前 2 天提醒「明天起不能送出」，前 1 天通知已不能送出、請聯絡網站管理員。不會自動送出或刪除草稿。',
    ifFails: '當天的提醒不會補發（隔天依當天的日期判斷）；登錄本身不受影響，期限只是提醒。',
  },
  'apply-player-transfers': {
    group: 'league', title: '球員轉隊生效', when: '每天 00:05',
    what: '把已到生效日的球員轉隊與釋出，反映到球員名單的所屬球隊。',
    ifFails: '球員所屬球隊晚一天才更新。',
  },
  'notify-push': {
    group: 'notify', title: '推播通知', when: '每分鐘',
    what: '檢查有沒有等待發送的通知，透過 Web Push 推到玩家的手機與電腦（另有新通知產生時立即喚醒的機制，這個排程是保險）。',
    ifFails: '推播延遲；站內通知本身不受影響。',
  },
  'notifications-purge': {
    group: 'cleanup', title: '清除舊通知', when: '每天 03:50',
    what: '刪除 60 天前的站內通知。',
    ifFails: '通知資料表多留一天，沒有其他影響。',
  },
  'cpbl-live-runs-purge': {
    group: 'cleanup', title: '清除即時同步紀錄', when: '每天 03:40',
    what: '刪除 45 天前的即時同步執行紀錄。',
    ifFails: '紀錄多留一天，沒有其他影響。',
  },
  'scrape-do-usage-purge': {
    group: 'cleanup', title: '清除 Scrape.do 用量紀錄', when: '每天 03:45',
    what: '刪除 400 天前的 Scrape.do 用量紀錄。',
    ifFails: '紀錄多留一天，沒有其他影響。',
  },
  'purge-unverified-accounts': {
    group: 'cleanup', title: '清除未驗證的帳號', when: '每天 03:55',
    what: '刪除「註冊後超過 30 天仍未驗證 email、最近 30 天也沒重寄過驗證信」而且沒有任何資料關聯（聯盟成員、邀請、額度、交易、選秀等）的帳號；有任何關聯的一律跳過。刪掉的信箱可以重新註冊。每次最多刪 500 個，結果記在 cron_business_runs。',
    ifFails: '未驗證的帳號多留一天，沒有其他影響；失敗時這個排程會顯示為失敗，可到 SQL Editor 先用 select public.purge_unverified_accounts(30, true) 預覽。',
  },
  'purge-cron-run-history': {
    group: 'cleanup', title: '清除排程執行紀錄', when: '每天 03:20',
    what: '刪除 3 天前的 pg_cron 執行紀錄，所以這個頁面的「最近執行紀錄」最多只看得到 3 天。',
    ifFails: '紀錄多留一些，沒有其他影響。',
  },
}

/** 取得排程說明；沒有登記的排程回傳 null，由畫面顯示「尚未補說明」。 */
export function cronJobInfo(jobname) {
  return Object.hasOwn(CRON_JOB_INFO, jobname) ? CRON_JOB_INFO[jobname] : null
}
