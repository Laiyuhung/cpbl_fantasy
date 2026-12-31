// 站內使用教學第 3 期（章節 11–15）：季後賽、歷史賽季與紀錄、通知、常見問題 FAQ、聯盟經理專區。
// 原則同 guideContent.js（見 issue #418）：規則以「現行程式行為」為準；能引用共用資料的就引用，不手抄第二份；
// 只存在伺服器程式（程式碼或資料庫函式）裡的數字放在下面的 GUIDE_FACTS_P3，
// tests/guide-content-phase3.test.mjs 會對照原始碼，數字被改掉測試就會失敗。
import { SETTING_OPTIONS, defaultSettings } from './leagueSettingsSchema.js'
import { parsePlayoffConfig, playoffConfigText } from './playoffConfigText.js'
import { NOTIFICATION_KINDS } from './notificationKinds.js'
import { POST_DRAFT_LOCKED_FIELDS } from './leagueSettingsLock.js'

const DEFAULTS = defaultSettings()
const PLAYOFF_SIZES = SETTING_OPTIONS['Playoffs'].map((v) => ({ raw: v, text: playoffConfigText(v), ...parsePlayoffConfig(v) }))

// 只存在伺服器程式裡的規則數字
export const GUIDE_FACTS_P3 = {
  playoffCycleHours: 2, // pg_cron playoff-cycle：'5 */2 * * *'（supabase/migrations/20261221_playoff_engine.sql、cronJobInfo.js）
  draftTickSeconds: 10, // pg_cron draft-tick：每 10 秒推進一次選秀（逾時自動選秀）（20261118_draft_realtime_and_autopick.sql、cronJobInfo.js）
  notificationRetentionDays: 60, // pg_cron notifications-purge：刪除 60 天前的站內通知（20270103_notifications.sql）
}
const G = GUIDE_FACTS_P3

// 選秀結束後鎖定的欄位清單在 leagueSettingsLock.js（編輯頁、伺服器儲存設定、這裡的教學共用同一份）；
// tests/guide-content-phase3.test.mjs 會對照畫面名稱 labels.js。
export { POST_DRAFT_LOCKED_FIELDS }

const notificationRows = NOTIFICATION_KINDS.filter((k) => k.pref).map((k) => [`${k.icon} ${k.label}`, k.guideDesc])

export const GUIDE_CHAPTERS_P3 = [
  // ═════════════════════════════════════════════════════════════════
  // 11. 季後賽
  //    依據：supabase/migrations/20261221_playoff_engine.sql（playoff_engine、playoff_plan、playoff_cycle_league）、
  //    20261224_no_playoffs_finish.sql、src/lib/shared/playoffConfigText.js、leagueSettingsSchema.js、
  //    src/components/overview/PlayoffBracket.js、PlayoffStageChip.js、StandingsSection.js（確定晉級的 x 標記）、
  //    src/lib/shared/tieNoteText.js（playoffTieText）、src/lib/server/domains/standings/service.js（checkEliminatedStatus）、
  //    roster/addDrop.js、roster/service.js、trade/service.js（淘汰鎖定）、cronJobInfo.js（playoff-cycle）
  // ═════════════════════════════════════════════════════════════════
  {
    slug: 'playoffs',
    title: '季後賽',
    summary: '季後賽的規模與賽制、種子怎麼決定、對戰圖怎麼讀、平手怎麼判，以及被淘汰之後會怎樣。',
    sections: [
      {
        id: 'setup',
        heading: '季後賽怎麼設定',
        blocks: [
          {
            t: 'p',
            text: '季後賽的規則在建立聯盟時決定（「季後賽設定」區塊），賽季開始（開始計分）之後就不能再改。和季後賽有關的欄位：',
          },
          {
            t: 'table',
            head: ['欄位', '選項', '預設'],
            rows: [
              ['季後賽規模', `${PLAYOFF_SIZES.map((s) => s.text).join('、')}、無季後賽（晉級隊數不能超過隊伍數）`, playoffConfigText(DEFAULTS.playoffs['Playoffs'])],
              ['同分排名規則', '種子較高者勝、直接對戰成績（只有季後賽平手時才使用，見下面的平手判定一節）', '種子較高者勝'],
              ['季後賽重新排種', '是、否', '是'],
              ['鎖定已淘汰隊伍', '是、否', '是'],
            ],
          },
          {
            t: 'list',
            items: [
              '「季後賽規模」的格式是晉級隊數加週數，例如 4 隊・2 週＝前 4 名晉級、季後賽打 2 週（每週打一輪）。',
              '選「無季後賽」的聯盟，例行賽打完就結算：最終名次就是例行賽排名，聯盟直接進入「已結束」。',
            ],
          },
        ],
      },
      {
        id: 'seeds',
        heading: '種子與賽程怎麼決定',
        blocks: [
          {
            t: 'steps',
            items: [
              '例行賽最後一週結束，而且每一場有對手的對戰都已經結算（有勝者或平手）之後，系統才會定案種子。',
              '種子依例行賽最終排名（同分依「排名與同分判定」一章的規則）：第 1 名＝種子 1，以此類推。',
              `系統每 ${G.playoffCycleHours} 小時檢查一次聯盟狀態，所以例行賽結束後，種子與季後賽對戰通常要等一下才會出現。`,
              '定案之後，每一個季後賽週會排好那一週的對戰；之後每一輪結束再排下一輪。',
            ],
          },
          {
            t: 'note',
            tone: 'info',
            text: '種子定案之前，對戰圖上會標示「預測種子（依即時戰績，例行賽結束後定案）」：那是用目前的即時戰績排出來的預測，之後可能會變動。',
          },
          {
            t: 'links',
            items: [
              { href: '/guide/standings#tiebreak', label: '例行賽同分怎麼排（排名與同分判定）' },
            ],
          },
        ],
      },
      {
        id: 'format',
        heading: '誰打季後賽、誰打排名賽',
        blocks: [
          {
            t: 'list',
            items: [
              '前幾名（依「季後賽規模」的隊數）打季後賽，爭冠軍；其餘的隊伍打排名賽，決定剩下的名次。兩邊在同一週一起進行，所以每個人每週都有對手。',
              '季後賽只有一條冠軍路線：贏的晉級下一輪，輸一場就掉進排名賽（例如輸掉 4 強賽的兩隊會打季軍賽，爭第 3、4 名）。',
              '隊數不是 2 的次方時，種子高的人輪空：例如 6 隊晉級，種子 1 和種子 2 第一輪直接晉級。輪空的場次在對戰圖上會顯示「輪空」。',
              '週數不夠打完（例如 8 隊要打排名賽、卻只有 1 週）時，打到最後一週為止，沒打完的名次依例行賽排名決定；對戰圖下方會有一行提示。',
            ],
          },
          {
            t: 'p',
            text: '「季後賽重新排種」會影響之後每一輪怎麼配對：',
          },
          {
            t: 'list',
            items: [
              '否（固定種子）：第一輪依標準對戰表（例如 8 隊是 1 對 8、4 對 5、2 對 7、3 對 6），之後勝者依對戰圖往下打（1 對 8 的勝者碰 4 對 5 的勝者）。',
              '是（重新排種）：每一輪都重新排，同一組裡種子最高的對最低的、次高的對次低的；輪空的永遠是最高種子。',
            ],
          },
        ],
      },
      {
        id: 'bracket',
        heading: '對戰圖怎麼讀',
        blocks: [
          {
            t: 'p',
            text: '季後賽對戰圖在聯盟「總覽」（季後賽期間與賽季結束後）和「對戰」頁（選到季後賽的那一週）都看得到，歷史賽季的「季後賽」分頁也是同一張圖。',
          },
          {
            t: 'list',
            items: [
              '標題旁的標籤會寫「重新排種」或「固定種子」，右上角是賽制（例如 4 隊・2 週）。',
              '圖由左到右是第 1 輪、第 2 輪…；實線是勝者晉級，虛線是敗者降到下面的排名賽。',
              '每一場有場次編號（G1、G2…）和進行狀態：未開始、進行中、已結束（剛打完還在算分時顯示「結算中」），並標出是第幾週與日期。',
              '還不知道對手時，會寫 G3 勝（第 3 場的勝者）、G3 敗或「待定」之類的來源；重新排種時下一輪要等上一輪打完才知道誰對誰，所以會列出所有可能的來源。',
              '「本週對戰」與對戰頁的每一場對戰上，會用小標籤標出場次名稱，例如 4強賽、冠軍賽、排名賽 · 第5、6名。',
            ],
          },
          {
            t: 'note',
            tone: 'tip',
            text: '例行賽戰績表裡，名字旁邊出現綠色的 x，代表這支隊伍已經確定晉級季後賽（只依結算戰績計算，不含進行中的對戰）。',
          },
        ],
      },
      {
        id: 'tiebreak',
        heading: '季後賽平手怎麼判',
        blocks: [
          {
            t: 'p',
            text: '季後賽沒有和局：一場對戰比分相同時，依聯盟設定的「同分排名規則」決定勝者，並在那一場標示「平手」。',
          },
          {
            t: 'list',
            items: [
              '種子較高者勝：直接由種子較高的一方晉級。',
              '直接對戰成績：先比兩隊在例行賽的對戰勝場；勝場也相同，再由種子較高者勝。',
              '平手的那一場，對戰圖會顯示「平手判定」，寫明依哪一個規則、雙方各自的數字（例如各有幾場例行賽對戰勝場）。',
            ],
          },
          {
            t: 'note',
            tone: 'info',
            text: '這個規則只用在季後賽與排名賽；例行賽有和局，同分時照「排名與同分判定」一章的三點規則排。',
          },
        ],
      },
      {
        id: 'after',
        heading: '被淘汰之後',
        blocks: [
          {
            t: 'p',
            text: '一支隊伍的名次確定（之後不會再有比賽）時，系統會把它記為「已淘汰」，並在所有名次都確定後寫入最終排名，聯盟狀態變成已結束。聯盟設定「鎖定已淘汰隊伍」為「是」時：',
          },
          {
            t: 'list',
            items: [
              '已淘汰的隊伍不能再 Add、Drop，也不能申請 Waiver；操作會被擋下，畫面提示「這支隊伍已被淘汰，不能進行異動」。',
              '提出交易、回應交易（接受、拒絕、取消）也都會被擋下：交易的任何一方已淘汰，會提示「交易發起人的隊伍已被淘汰」或「交易對象的隊伍已被淘汰」。',
              '換先發、板凳（移動陣容）不受影響。',
              '已經送出、還沒處理的 Waiver 申請，會在處理時失敗（原因：隊伍已被淘汰）。',
            ],
          },
          {
            t: 'note',
            tone: 'info',
            text: '「鎖定已淘汰隊伍」設為「否」的聯盟，淘汰之後仍可以 Add、Drop 與交易，名次已經確定、不會再影響結果。',
          },
          {
            t: 'links',
            items: [
              { href: '/guide/matchups', label: '回「對戰與計分」' },
              { href: '/guide/history', label: '下一章：歷史賽季與紀錄' },
            ],
          },
        ],
      },
    ],
  },

  // ═════════════════════════════════════════════════════════════════
  // 12. 歷史賽季與紀錄
  //    依據：src/app/history/page.js、src/app/history/[leagueId]/page.js、src/components/history/*（StandingsTab、
  //    MatchupsTab、PlayoffTab、TransactionsTab、DraftTab、SettingsTab、SeriesRankings、SeasonSwitcher）、
  //    src/components/Navbar.js（導覽列的「歷史賽季」「紀錄」）、src/app/league/[leagueId]/record_book/page.js
  // ═════════════════════════════════════════════════════════════════
  {
    slug: 'history',
    title: '歷史賽季與紀錄',
    summary: '回顧已結束的賽季（戰績、每週對戰、季後賽、異動、選秀），以及聯盟裡的「紀錄」頁各個表格的意思。',
    sections: [
      {
        id: 'overview',
        heading: '歷史賽季頁',
        blocks: [
          {
            t: 'p',
            text: '導覽列的「歷史賽季」列出你參加過、而且已經結束的聯盟。聯盟結束後會自動出現在這裡，不用另外操作。',
          },
          {
            t: 'list',
            items: [
              '最上面的「我的歷年成績」：參加聯盟數、冠軍次數（含前三名次數）、最佳名次、累計戰績（例行賽 W-L-T）與賽季數。',
              '計分方式不同，勝敗與名次的意義就不一樣，所以類別制、單勝制、積分制是分開統計的。',
              '下面依賽季分頁，每個賽季底下是你當年的聯盟卡片：隊數、冠軍、你的名次與例行賽戰績。點卡片進去看細節。',
            ],
          },
        ],
      },
      {
        id: 'tabs',
        heading: '單一賽季的各個分頁',
        blocks: [
          {
            t: 'table',
            head: ['分頁', '內容'],
            rows: [
              ['戰績', '最終戰績：前三名領獎台，以及例行賽的 W-L-T、排名、勝率、連勝／連敗與季後賽後的最終名次。'],
              ['每週對戰', '每一週每一場對戰的比分與結果。'],
              ['季後賽', '季後賽的對戰圖（與聯盟總覽的季後賽對戰圖相同，見「季後賽」一章），以及賽制設定。'],
              ['異動', '那個賽季的 Add、Drop、交易等球員異動紀錄。'],
              ['選秀', '選秀結果與順位。'],
              ['設定', '那個聯盟當時的設定。'],
              ['歷年排名', '同一個聯盟每年的最終名次（只有聯盟有多個賽季時才會出現）。'],
            ],
          },
          {
            t: 'list',
            items: [
              '頁面上方的賽季切換可以直接跳到同一個聯盟的其他賽季，停留在同一個分頁。',
              '你沒有參加那一年的話（網站管理員除外），只能看這個聯盟歷年的最終排名；完全沒參加過這個聯盟的人，會看到「你沒有參加過這個聯盟」。',
            ],
          },
          { t: 'links', items: [{ href: '/guide/playoffs#bracket', label: '季後賽對戰圖怎麼讀' }] },
        ],
      },
      {
        id: 'record-book',
        heading: '聯盟「紀錄」頁',
        blocks: [
          {
            t: 'p',
            text: '聯盟導覽列的「紀錄」是這個聯盟目前這個賽季的統計，不是歷史賽季。上方會顯示玩家數、已結束的週數與對戰場數，下面依序是：',
          },
          {
            t: 'table',
            head: ['表格', '意思'],
            rows: [
              ['數據估計排名', '用每個人每週的數據逐項比較，估計如果每週都和其他所有人各打一場的戰績與名次，並和聯盟總覽的「即時」戰績並排；差距欄用 ▲▼ 標示即時名次比估計好或差。標 * 的玩家代表估計與即時的場數不同（例如輪空）。積分制沒有各項目的勝負，這個表不會有內容。'],
              ['球季累計・打擊／投球', '每位玩家目前為止各項數據的累計。'],
              ['各項目勝負紀錄・打擊／投球（W-L-T）', '每位玩家在每一個計分項目上，對上自己每週的對手所累積的勝、敗、和；只計算已結束的週次。'],
              ['歷史最佳／最差・打擊／投球', '已結束的週次中，每個項目最好與最差的一週是誰、第幾週、數值是多少；有人並列時會標示並列的人數。'],
            ],
          },
          {
            t: 'note',
            tone: 'info',
            text: '只有已經結束的週次才會計入這些紀錄；進行中的那一週不算，所以賽季剛開始、還沒有已結束的週次時，「歷史最佳／最差」表格不會出現。',
          },
          {
            t: 'links',
            items: [
              { href: '/guide/standings', label: '排名與同分判定' },
              { href: '/guide/notifications', label: '下一章：通知' },
            ],
          },
        ],
      },
    ],
  },

  // ═════════════════════════════════════════════════════════════════
  // 13. 通知
  //    依據：src/lib/shared/notificationKinds.js（種類的唯一清單）、src/app/notifications/page.js、
  //    src/app/notifications/guide/page.js、docs/NOTIFICATIONS.md、supabase/migrations/20270103_notifications.sql
  // ═════════════════════════════════════════════════════════════════
  {
    slug: 'notifications',
    title: '通知',
    summary: '站內通知與手機／電腦推播：會通知什麼事、怎麼開關、怎麼靜音某個聯盟。',
    sections: [
      {
        id: 'kinds',
        heading: '會通知哪些事',
        blocks: [
          {
            t: 'p',
            text: '導覽列的 🔔 會顯示未讀數量，點進去是通知列表（可依種類篩選）。聯盟裡發生下面這些事時會通知你：',
          },
          { t: 'table', head: ['種類', '什麼時候會通知'], rows: notificationRows },
          {
            t: 'list',
            items: [
              '通知設定頁的「送一則測試通知」會產生一則「系統」通知，用來確認推播有沒有通。',
              `站內通知只保留 ${G.notificationRetentionDays} 天，之後會自動清掉。`,
            ],
          },
        ],
      },
      {
        id: 'settings',
        heading: '怎麼管理通知',
        blocks: [
          {
            t: 'p',
            text: '通知頁上方有「通知」與「設定」兩個分頁。在「設定」裡：',
          },
          {
            t: 'list',
            items: [
              '「要收哪些通知」：每一種類別可以各自開關（系統通知不能關）。',
              '「靜音某個聯盟」：打開之後，這個聯盟的通知全部不收，站內與推播都不會有。',
              '「手機／電腦推播」：顯示這台裝置有沒有開啟推播、已開啟推播的所有裝置（可以移除不用的裝置），以及「全部裝置的推播總開關」——關掉之後仍會收到站內通知。',
              '通知列表可以「全部標為已讀」，也可以「清除已讀」。',
            ],
          },
          {
            t: 'note',
            tone: 'tip',
            text: '想在手機收到推播，需要先把網站加到主畫面（iPhone 一定要）並開啟推播，步驟在通知教學；教學頁不用登入就能看。',
          },
          { t: 'links', items: [{ href: '/notifications/guide', label: '加到主畫面、開啟推播（通知教學）' }] },
        ],
      },
      {
        id: 'missing',
        heading: '收不到通知時',
        blocks: [
          {
            t: 'steps',
            items: [
              '先看「設定」：那一種類別是不是關了、這個聯盟是不是被靜音了。',
              '要收推播的話，確認這台裝置顯示「已開啟推播」，且推播總開關是開的；按「送一則測試通知」，幾秒內應該會跳出來。',
              '提示「裝置沒有收到」代表這台裝置的推播登記可能已經失效，先關閉再重新開啟推播。',
              '瀏覽器顯示通知權限被封鎖時，要先到瀏覽器或手機的設定把這個網站的通知改成允許。',
            ],
          },
          {
            t: 'links',
            items: [
              { href: '/notifications/guide', label: '通知教學（各種裝置的做法）' },
              { href: '/guide/faq', label: '下一章：常見問題' },
            ],
          },
        ],
      },
    ],
  },

  // ═════════════════════════════════════════════════════════════════
  // 14. 常見問題 FAQ
  //    依據：各題的訊息文字都取自原始碼：src/lib/server/domains/roster/addDrop.js、service.js（moveRoster）、
  //    src/app/league/[leagueId]/roster/MoveModal.js、src/lib/shared/waiver.js、src/app/league/[leagueId]/players/page.js、
  //    roster/page.js（「未上場」「二軍」）、draft 領域與選秀室、standings/service.js（淘汰）、cronJobInfo.js（draft-tick）
  // ═════════════════════════════════════════════════════════════════
  {
    slug: 'faq',
    title: '常見問題 FAQ',
    summary: '為什麼球員沒有數據、Waiver 為什麼失敗、換陣容沒生效、選秀時間到了沒反應……逐題對照畫面上實際會出現的訊息。',
    sections: [
      {
        id: 'no-stats',
        heading: '為什麼我的球員沒有數據？',
        blocks: [
          {
            t: 'list',
            items: [
              '比賽還沒打完，或賽後還沒登錄：成績是賽後登錄到網站才計入，賽後會有一點延遲；想在比賽中看分數，可以打開「即時數據」。',
              '球隊已經登錄了當天的比賽，但這位球員沒有數據時，球員旁邊會標示「未上場」；他當天在二軍期間則會標示「二軍」。',
              '那一天球隊沒有比賽（休兵、延賽）。延賽的比賽不會鎖定陣容。',
              '球員放在 NA 格：NA 格的球員不佔 Active 名單名額，數據也不列入計分。',
            ],
          },
          {
            t: 'links',
            items: [
              { href: '/guide/matchups#data', label: '數據什麼時候會更新' },
              { href: '/guide/matchups#live', label: '即時數據' },
              { href: '/guide/roster#na', label: 'NA 格的規則' },
            ],
          },
        ],
      },
      {
        id: 'waiver-fail',
        heading: 'Waiver 申請為什麼失敗？',
        blocks: [
          {
            t: 'p',
            text: '失敗的申請會在 Waiver 視窗與通知裡寫明原因，常見的有：順位低於其他玩家、陣容超過上限、本週 Add 次數已用完、要 Drop 的球員已不在你的陣容或正在交易中、陣容有一軍球員放在 NA 格，以及隊伍已被淘汰。每一種原因的意思與處理方式整理在「Waiver 與自由球員」一章。',
          },
          {
            t: 'links',
            items: [
              { href: '/guide/waiver#manage', label: '失敗原因一覽' },
              { href: '/guide/waiver#process', label: '系統怎麼決定誰拿到球員' },
            ],
          },
        ],
      },
      {
        id: 'add-blocked',
        heading: '為什麼不能 Add 球員？',
        blocks: [
          {
            t: 'p',
            text: '直接 Add 被擋下時，畫面會顯示原因，對應如下：',
          },
          {
            t: 'table',
            head: ['畫面訊息', '怎麼辦'],
            rows: [
              ['球員總數已超過上限', '名單已經滿了（所有格位加總）：先 Drop 一位球員再 Add，或在 Add 時一併指定要 Drop 的球員。'],
              ['先發人數已超過上限', 'Active 名單（含板凳、不含 NA）會超過聯盟設定的上限：先釋出一位球員，或把非一軍球員放進 NA 格。'],
              ['外籍球員名單人數已超過上限', '外籍球員的名單人數已達聯盟上限，要先 Drop 一位外籍球員。'],
              ['外籍球員先發人數已超過上限', 'Active 名單的外籍球員已達 Active 上限，改加本土球員，或先釋出一位外籍球員。'],
              ['本週異動次數已達上限', '這一週的 Add 次數已經用完（Drop 與交易不算），下週再加。'],
              ['這支隊伍已被淘汰', '聯盟設定了「鎖定已淘汰隊伍」，名次確定之後不能再異動。'],
            ],
          },
          {
            t: 'links',
            items: [
              { href: '/guide/waiver#add', label: 'Add 的規則' },
              { href: '/guide/playoffs#after', label: '被淘汰之後' },
            ],
          },
        ],
      },
      {
        id: 'roster-move',
        heading: '換陣容為什麼沒生效？',
        blocks: [
          {
            t: 'table',
            head: ['畫面訊息', '原因'],
            rows: [
              ['不能修改過去日期的陣容', '只能改今天與之後的陣容。'],
              ['比賽開打後，不能移動先發球員', '球員所屬球隊的比賽開打後，先發格位上的球員就鎖住了。'],
              ['比賽開打後，不能把板凳球員換上先發', '開打後板凳球員不能換進先發格位（板凳與 NA 之間仍可互換）。'],
              ['超過 Active 名單人數上限', '換上去之後 Active 球員會超過上限。'],
              ['超過外籍球員 Active 上限', '換上去之後先發的外籍球員會超過上限。'],
              ['不能移到 NA', '一軍（MAJOR）身分的球員不能放進 NA 格。'],
              ['這個位置已滿，請選擇要交換的球員', '目標格位已經有人，要選一位球員互換。'],
              ['陣容剛剛有變動，請重新整理後再試一次', '同一時間陣容被改動過（例如另一個視窗或 Waiver 剛處理完），重新整理再操作。'],
            ],
          },
          {
            t: 'note',
            tone: 'tip',
            text: '改某一天的陣容，會一路覆蓋到之後每一天；想只改單日，要到那一天再改回來。',
          },
          { t: 'links', items: [{ href: '/guide/roster#lock', label: '開打後的鎖定規則' }, { href: '/guide/roster#move', label: '怎麼換位置' }] },
        ],
      },
      {
        id: 'draft-no-reaction',
        heading: '選秀時間到了沒反應？',
        blocks: [
          {
            t: 'list',
            items: [
              `倒數結束後，系統約每 ${G.draftTickSeconds} 秒會推進一次選秀，所以計時歸零之後通常要等幾秒才會自動選人，這是正常的。`,
              '選秀室只在開始前約 30 分鐘才開放；更早進去會看到「選秀室尚未開放」。',
              '畫面卡住不動時先重新整理；選秀室連線中斷時會自動改用輪詢更新。',
              '還沒有選秀順序的話，選秀不會開始：要先鎖定隊伍名單，再由管理員產生選秀順序（選秀開始前一段時間，系統也會自動產生）。',
            ],
          },
          {
            t: 'links',
            items: [
              { href: '/guide/draft#room', label: '進入選秀室' },
              { href: '/guide/draft#timeout', label: '時間到了沒選會怎樣' },
            ],
          },
        ],
      },
      {
        id: 'trade-fail',
        heading: '交易為什麼沒有成立？',
        blocks: [
          {
            t: 'p',
            text: '交易送出之後，可能因為對方拒絕、發起人取消、否決票數足夠、審核期間任何一方陣容會超過上限、過了交易截止日，或有一方已被淘汰而取消。交易視窗與通知會寫明「已取消」的原因，各種原因整理在「交易」一章。',
          },
          {
            t: 'links',
            items: [
              { href: '/guide/trades#result', label: '交易結果與取消原因' },
              { href: '/guide/trades#veto', label: '審核與否決' },
            ],
          },
        ],
      },
      {
        id: 'login-locked',
        heading: '登入不進去、被鎖住了？',
        blocks: [
          {
            t: 'p',
            text: '密碼連續輸錯會暫時鎖住帳號，系統會寄一封解鎖信到你的信箱；忘記密碼可以直接用信箱重設。做法與時間限制都寫在「註冊與登入」一章。',
          },
          {
            t: 'links',
            items: [
              { href: '/guide/account#locked', label: '帳號被鎖住怎麼辦' },
              { href: '/guide/account#forgot', label: '忘記密碼' },
              { href: '/guide/commissioner', label: '下一章：聯盟經理專區' },
            ],
          },
        ],
      },
    ],
  },

  // ═════════════════════════════════════════════════════════════════
  // 15. 聯盟經理專區（管理員／共同管理員）
  //    依據：src/app/league/[leagueId]/league_settings/page.js、edit_league_settings/page.js（postDraftRestrictedFields、
  //    isFieldDisabled、statusNote）、src/app/api/league-settings/route.js（賽季中只能改名稱）、
  //    src/lib/server/domains/standings/service.js（setTeamsFinalized）、membership/service.js（removeMember、changeMemberRole）、
  //    src/components/overview/JoinRequestsPanel.js、src/components/leagueForm/labels.js、src/lib/shared/roles.js
  // ═════════════════════════════════════════════════════════════════
  {
    slug: 'commissioner',
    title: '聯盟經理專區',
    summary: '給管理員與共同管理員：編輯設定、鎖定隊伍、審核加入、調整權限與移出成員。',
    sections: [
      {
        id: 'roles',
        heading: '管理員與共同管理員',
        blocks: [
          {
            t: 'list',
            items: [
              '管理員：聯盟建立者，擁有全部權限，每個聯盟只有一位，不能被更改角色，也不能退出（要結束只能刪除整個聯盟）。',
              '共同管理員：協助管理聯盟設定的管理員，可以編輯設定、鎖定隊伍、審核加入、移出一般玩家。',
              '玩家：只能管理自己的隊伍。',
              '只有管理員可以調整或移出共同管理員；共同管理員之間不能互相調整。不能修改自己的角色。',
            ],
          },
          {
            t: 'p',
            text: '在「聯盟設定」按「管理權限」，可以把玩家設為共同管理員或改回玩家，也可以把成員移出聯盟。',
          },
        ],
      },
      {
        id: 'edit-settings',
        heading: '編輯聯盟設定：什麼時候能改、改得了什麼',
        blocks: [
          {
            t: 'p',
            text: '管理員與共同管理員在「聯盟設定」按「編輯設定」，可以調整聯盟的規則。能改哪些，要看聯盟目前的階段：',
          },
          {
            t: 'table',
            head: ['階段', '可以修改的項目'],
            rows: [
              ['選秀前', '所有設定。選秀順序一旦產生（不用等到開始選秀），「選秀方式」「選秀時間」「每次選秀時限」與「選秀順位方式」也會鎖定（伺服器也會擋）；順位本身在選秀開始前仍可由管理員調整。'],
              ['選秀進行中、選秀後・開季前', `下面這些欄位會標示「已鎖定」，伺服器也會擋（只送出沒改動的值不受影響），其餘仍可修改。`],
              ['賽季中、季後賽、已結束', '只能修改聯盟名稱，其他一律不能動（伺服器也會擋）。'],
            ],
          },
          {
            t: 'p',
            text: '選秀進行中與選秀後・開季前已鎖定的欄位：',
          },
          { t: 'list', items: POST_DRAFT_LOCKED_FIELDS.map((f) => f.label) },
          {
            t: 'note',
            tone: 'info',
            text: '聯盟名稱任何階段都可以改。畫面上方會顯示目前階段與一則說明。',
          },
          { t: 'links', items: [{ href: '/guide/create-league#fields', label: '每個設定欄位的意思與預設值' }] },
        ],
      },
      {
        id: 'finalize',
        heading: '鎖定隊伍名單、產生選秀順序',
        blocks: [
          {
            t: 'steps',
            items: [
              '人數到齊後，在「聯盟設定」按「鎖定隊伍」。成員人數必須是偶數才能鎖定。',
              '鎖定後「刪除聯盟」與「退出聯盟」按鈕會隱藏，也不會再有人能加入或退出。',
              '要再調整人數時，按「解除鎖定」。鎖定與解除鎖定都只能在選秀前進行。',
              '鎖定之後，在「選秀管理」按「產生選秀順序」（沒有先鎖定隊伍會被擋下，提示請先鎖定隊伍）。順序一旦產生就不容易復原，系統會再跳出確認。',
            ],
          },
          {
            t: 'links',
            items: [
              { href: '/guide/draft#prepare', label: '選秀前的準備' },
              { href: '/guide/join-league#blocked', label: '玩家為什麼加不進來' },
            ],
          },
        ],
      },
      {
        id: 'members',
        heading: '邀請、審核加入與移出成員',
        blocks: [
          {
            t: 'list',
            items: [
              '邀請：用邀請連結或直接邀請成員，做法見「加入聯盟」一章；邀請連結的邀請碼每天（台灣日期）自動更新，過期的舊連結不能用。',
              '「邀請權限」決定誰能邀請：僅管理員，或所有玩家都能邀請。',
              '公開聯盟：打開「公開聯盟」後，任何人都能在公開聯盟頁看到並加入；再打開「加入需管理員審核」，從公開聯盟頁來的人要等你核准才會成為成員。',
              '審核加入：待審名單在聯盟總覽的「加入審核」，可以逐一核准或拒絕，系統會通知對方；用邀請連結加入的人不需要審核。',
              '移出成員：只有選秀前、而且隊伍名單還沒鎖定時，才看得到「管理權限」裡成員旁邊的垃圾桶。移出後他會立刻不能再查看這個聯盟；這個階段還沒有陣容與對戰資料，所以只會移除他的成員資格。再次受邀時，他可以重新加入。',
            ],
          },
          {
            t: 'note',
            tone: 'warn',
            text: '隊伍名單鎖定之後，不能退出，也不能移出成員，要先解除鎖定。選秀開始以後，不論是自己退出或被移出成員都不行（畫面上「退出聯盟」會換成說明文字）；想離開的人，只能請管理員把他的隊伍移轉給別人，見下一段「隊伍移轉」。管理員不能被移出。',
          },
          {
            t: 'links',
            items: [
              { href: '/guide/join-league', label: '加入聯盟' },
              { href: '/guide/create-league', label: '建立聯盟' },
              { href: '/guide', label: '回教學目錄' },
            ],
          },
        ],
      },
      {
        id: 'transfer',
        heading: '隊伍移轉：選秀後離開聯盟的唯一方式',
        blocks: [
          {
            t: 'list',
            items: [
              '選秀開始以後，成員不能自己退出，管理員也不能移出成員。想離開的人，只能請管理員把他的隊伍移轉給另一位玩家。',
              '誰能做：聯盟管理員與共同管理員，入口在「管理權限」裡的「移轉隊伍」。共同管理員的隊伍只有管理員能移轉，管理員自己的隊伍不能移轉。',
              '流程：選要移轉的成員，輸入接手者的註冊信箱或使用者 ID，確認後按「送出接手請求」。對方會收到站內通知，登入後按「接受並接手隊伍」才會真的移轉；按「婉拒」就結束。請求 7 天內有效，過期或送出後都可以取消。',
              '接手的人必須已經註冊、不是這個聯盟的成員，而且在這個聯盟還沒有任何隊伍資料。',
              '移轉後：陣容、持有球員、選秀順位、對戰與戰績、交易與 Waiver 紀錄都換到接手者名下，原成員失去這支隊伍；原成員的選秀待選清單與關注球員會被清掉；接手者的隊伍暱稱改用他的帳號名稱，角色是一般玩家。',
              '選秀進行中不能移轉：送出接手請求、接手者按「接受並接手隊伍」、網站管理員直接移轉都會被擋下，要等選秀結束後再操作。選秀前送出的請求如果拖到選秀進行中才被接受，接受時也會被擋（接手者會看到「這個聯盟正在選秀，暫時不能接手隊伍，請等選秀結束後再試」），選秀結束後再按一次就可以。選秀前、選秀後（開季前）、賽季中、季後賽都可以移轉。',
            ],
          },
          {
            t: 'links',
            items: [
              { href: '/guide/commissioner#members', label: '邀請、審核加入與移出成員' },
              { href: '/guide', label: '回教學目錄' },
            ],
          },
        ],
      },
    ],
  },
]

export const GUIDE_UPCOMING_AFTER_P3 = []
