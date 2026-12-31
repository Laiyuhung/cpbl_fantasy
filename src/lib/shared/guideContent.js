// 站內使用教學（/guide）的內容。頁面只負責排版，要改文字只改這個檔案。
//
// 原則（見 issue #418）：
//   · 規則以「現行程式行為」為準；每一章下方註解寫了依據的程式位置，改規則時請一起更新並跑 tests/guide-content.test.mjs。
//   · 文字來源單一：能從共用資料取得的（計分方式、格位說明、設定欄位名稱與預設值、時間限制…）一律引用，不手抄第二份。
//     少數只存在伺服器程式裡的數字放在 GUIDE_FACTS，測試會對照原始碼，數字被改掉測試就會失敗。
//   · 內容用「區塊」描述，頁面（src/components/guide/GuideBlocks.js）依區塊種類排版：
//       { t: 'p', text }                      一段文字
//       { t: 'steps', items }                 有順序的操作步驟
//       { t: 'list', items }                  條列
//       { t: 'note', tone, text }             提示（tone：tip／info／warn）
//       { t: 'table', head, rows }            表格
//       { t: 'glossary', items: [{ term, def }] }  名詞表
//       { t: 'scoringTypes' }                 三種計分方式（取自 scoringTypes.js）
//       { t: 'settings', sections }           聯盟設定欄位表（取自 leagueSettingsSchema.js ＋ labels.js）
//       { t: 'links', items: [{ href, label }] }   站內連結
import { MAX_NAME } from './accountInput.js'
import { MIN_LEAD_HOURS, MAX_LEAGUES_PER_SLOT } from './draftSlots.js'
import { NA_SLOT_MAX, ACTIVE_ROSTER_MAX } from './rosterSlots.js'
import { SCORING_TYPE_INFO, SCORING_COMMON_RULES } from './scoringTypes.js'
import { ROLE_LABELS, ROLE_DESCRIPTIONS } from './roles.js'
import { START_OPTION_WEEKS } from './startScoringOptions.js'
import { LEGEND_TEXT } from './legendTerms.js'
import { GUIDE_CHAPTERS_P2 } from './guideContentPhase2.js'
import { GUIDE_CHAPTERS_P3, GUIDE_UPCOMING_AFTER_P3 } from './guideContentPhase3.js'
import { GUIDE_CHAPTERS_P4, GUIDE_FACTS_P4 } from './guideContentPhase4.js'

// 只存在伺服器程式裡的規則數字。tests/guide-content.test.mjs 會對照原始碼確認沒有漂移。
export const GUIDE_FACTS = {
  minPasswordLength: 6, // src/lib/server/password.js MIN_PASSWORD_LENGTH
  verifyLinkHours: 24, // src/app/api/register/route.js（驗證連結有效時間）
  resetLinkMinutes: 60, // src/app/api/forgot-password/route.js RESET_TTL_MINUTES
  unlockLinkMinutes: 60, // src/lib/server/loginRateLimit.js UNLOCK_TTL_MIN；教學寫的「每個帳號每小時最多一封」＝同一時間最多一個有效 token（login_unlock_set）× 60 分鐘有效
  loginEmailMaxFails: 5, // loginRateLimit.js EMAIL_RULE.max
  loginWindowMinutes: 15, // EMAIL_RULE.windowMin
  loginLockMinutes: 15, // EMAIL_RULE.lockMin
  loginIpMaxFails: 30, // IP_RULE.max
  mailIpPerHour: 10, // MAIL_RULE.max（忘記密碼、重寄驗證信）
  registerIpPerHour: 20, // REG_RULE.max
  dailyEmails: 5, // src/lib/server/emailRateLimit.js MAX_DAILY_EMAILS
  sessionDays: 180, // src/lib/shared/session.js SESSION_MAX_AGE_SEC
  draftBufferSeconds: 10, // draft_pick_duration_seconds：設定的時間 +10 秒
  draftAutoGenerateHours: 12, // auto_generate_draft_picks：live_draft_time <= now() + interval '12 hours'（20261116_na_slot_and_roster_slim.sql）
  draftMaintenanceMinutes: 30, // 排程 draft-maintenance 每 30 分鐘跑一次（20261214_consolidate_cron_jobs.sql、cronJobInfo.js）
  draftPollSeconds: 5, // 選秀室即時推送中斷時的輪詢間隔（draft/page.js 的 POLL_MS）
  draftDaysBeforeSeason: 2, // 選秀時間必須比開季日早 2 天以上（labels.js 的提示、CreateLeagueForm.js 的驗證）
  manualDeadlineMinDays: 2, // 手動登錄的登錄期限最晚是開始計分日前 N 天（src/lib/shared/manualDraftDeadline.js MANUAL_DEADLINE_MIN_DAYS_BEFORE_START，#503 決定 5.9）
  manualHardStopDays: 1, // 開始計分日前 N 天起不能送出手動登錄（offline_draft_submit 的 v_start - 1、manualDraftHardStopDate，決定 5.2）
  offlineReminderTime: '09:00', // 排程 offline-draft-reminders 每天台灣時間（20270181：UTC '0 1 * * *'）
  createCutoffDays: 5, // 最晚開始計分日往前推幾天停止建立與續開聯盟（src/lib/shared/createCutoff.js 的 CREATE_CUTOFF_DAYS，#507）
  weightMin: -10, // 積分制的項目權重下限（CreateLeagueForm.js／edit_league_settings 的 validateWeight）
  weightMax: 10,
  weightDefault: '1.0', // 勾選項目時畫面上預設的權重（LeagueSettingsSections.js）
  draftRoomOpenHint: '選秀開始前約 30 分鐘', // draft/page.js 的提示文字
  batterPositionGames: 8, // supabase/migrations/20261207_position_eligibility_2026_2027.sql
  spStarts: 3,
  rpAppearances: 5,
}

const F = GUIDE_FACTS

export const GUIDE_CHAPTERS = [
  // ══════════════════════════════════════════════════════════════════
  // 1. 註冊與登入
  //    依據：src/app/register、login、forgot-password、reset-password、verify-email、unlock-login、profile 頁面；
  //    src/app/api/register、login、forgot-password、resend-verification 路由；src/lib/server/loginRateLimit.js、
  //    emailRateLimit.js、password.js；src/lib/shared/session.js、accountInput.js
  // ══════════════════════════════════════════════════════════════════
  {
    slug: 'account',
    title: '註冊與登入',
    summary: '建立帳號、驗證信箱、登入；忘記密碼、被鎖住時怎麼辦；在個人資料頁改暱稱、信箱與密碼。',
    sections: [
      {
        id: 'register',
        heading: '註冊帳號',
        blocks: [
          {
            t: 'steps',
            items: [
              '開啟「註冊」頁（登入頁最下方的「立即註冊」）。',
              `填寫暱稱（最多 ${MAX_NAME} 個字）、電子信箱、密碼（至少 ${F.minPasswordLength} 個字元），並把密碼再輸入一次。`,
              '按「註冊」。畫面會顯示「驗證信已寄出」。',
              `到信箱點開驗證信裡的連結，完成信箱驗證。驗證連結 ${F.verifyLinkHours} 小時內有效。`,
              '驗證成功後回到登入頁登入。',
            ],
          },
          {
            t: 'note',
            tone: 'warn',
            text: '信箱還沒驗證完成之前，登入時會顯示「請先完成信箱驗證再登入」，並提供「重新寄送驗證信」。',
          },
          {
            t: 'list',
            items: [
              '找不到驗證信：先檢查「垃圾郵件」或「促銷內容」匣。',
              '等了幾分鐘還是沒收到：在註冊成功畫面（或登入被擋時）按「重新寄送驗證信」。',
              `信箱大小寫視為相同：大寫、小寫輸入不能註冊成兩個帳號。`,
              `為了保護帳號，每個帳號每天最多寄 ${F.dailyEmails} 封系統信（驗證信、密碼重設信、「你已經有帳號」通知合計）。同一個網路每小時最多 ${F.registerIpPerHour} 次註冊嘗試。`,
              '如果這個信箱其實已經註冊過，畫面仍然顯示和註冊成功一樣的結果（網站不會透露哪些信箱有帳號），但我們會另外寄一封「你已經有帳號」的通知給帳號本人。',
            ],
          },
        ],
      },
      {
        id: 'login',
        heading: '登入',
        blocks: [
          {
            t: 'steps',
            items: [
              '開啟登入頁，輸入註冊時的電子信箱與密碼。',
              '登入成功後會進入首頁。如果你的帳號被標記為「需要先更換密碼」，登入後會先帶你到「設定新密碼」頁，設定完才能繼續。',
            ],
          },
          {
            t: 'p',
            text: `登入狀態最長保留約半年（${F.sessionDays} 天），使用中會自動延長，所以平常不需要一直重新登入。在別的裝置改了密碼、或在個人資料頁選「登出其他所有裝置」，其他裝置會立刻登出。`,
          },
        ],
      },
      {
        id: 'locked',
        heading: '輸錯密碼太多次被鎖住',
        blocks: [
          {
            t: 'p',
            text: `同一個信箱在 ${F.loginWindowMinutes} 分鐘內輸錯 ${F.loginEmailMaxFails} 次密碼，就會被鎖住 ${F.loginLockMinutes} 分鐘；同一個網路（IP）在 ${F.loginWindowMinutes} 分鐘內累計輸錯 ${F.loginIpMaxFails} 次也會被鎖 ${F.loginLockMinutes} 分鐘。鎖住期間，連正確的密碼都不能登入。`,
          },
          {
            t: 'steps',
            items: [
              `最快的解法：剛被鎖住的當下，如果這個信箱已註冊，我們會寄一封「解鎖連結」到信箱（每個帳號每小時最多一封，連結 ${F.unlockLinkMinutes} 分鐘內有效）。`,
              '點開信裡的連結，會看到「解除登入鎖定」頁，按下「解除登入鎖定」就能立刻重新登入。光是打開連結不會解鎖，一定要按按鈕（避免信箱的連結預覽或防毒軟體自動點開就把鎖解掉）。',
              `沒收到信、或不想處理：等 ${F.loginLockMinutes} 分鐘後自動解鎖，再用正確的密碼登入。`,
            ],
          },
        ],
      },
      {
        id: 'forgot',
        heading: '忘記密碼',
        blocks: [
          {
            t: 'steps',
            items: [
              '在登入頁按「忘記密碼？」。',
              '輸入註冊時的電子信箱，按「寄送重設連結」。',
              `到信箱點開重設連結（${F.resetLinkMinutes} 分鐘內有效），輸入新密碼兩次，按「設定新密碼」。`,
              '回到登入頁，用新密碼登入。',
            ],
          },
          {
            t: 'list',
            items: [
              '不論信箱有沒有註冊，畫面的提示都是一樣的（「如果這個信箱已註冊，重設連結會寄到你的信箱」），這是刻意的，避免被拿來探測誰註冊過。',
              `連結過期了就重新申請一次。同一個網路每小時最多申請 ${F.mailIpPerHour} 次（重寄驗證信也算在內）。`,
              '信箱還沒驗證的帳號也可以用忘記密碼；重設成功後，信箱也會一併完成驗證。',
            ],
          },
        ],
      },
      {
        id: 'profile',
        heading: '個人資料與帳號安全',
        blocks: [
          {
            t: 'p',
            text: '登入後從左側選單最下方的使用者名稱，選「個人資料設定」，分成「基本資料」與「帳號安全」兩頁。',
          },
          {
            t: 'list',
            items: [
              '顯示名稱（暱稱）：可以隨時修改。',
              `電子信箱：換信箱要再輸入一次目前的密碼，新信箱需要重新驗證，我們也會寄一封通知到舊信箱。換信箱同樣受每天 ${F.dailyEmails} 封系統信的限制。`,
              `變更密碼：新密碼至少 ${F.minPasswordLength} 個字元，不能和目前的密碼相同。變更後這一台維持登入，其他裝置需要用新密碼重新登入。`,
              '登出其他所有裝置：這台維持登入，其他裝置（包含被複製出去的登入狀態）全部失效。懷疑帳號被別人用過時可以按。',
            ],
          },
        ],
      },
    ],
  },

  // ══════════════════════════════════════════════════════════════════
  // 2. 名詞表
  //    依據：src/lib/shared/legendTerms.js（圖例共用）、scoringTypes.js、rosterSlots.js、roles.js、
  //    src/lib/shared/leagueSettingsSchema.js（預設值）、src/components/LegendModal.js
  // ══════════════════════════════════════════════════════════════════
  {
    slug: 'glossary',
    title: '名詞表',
    summary: '名單、格位、FA／Waiver、Add／Drop、洋將、三種計分方式、管理員、積分與等級等常見用語。網站各頁的「名詞說明」按鈕也是同一份說明。',
    sections: [
      {
        id: 'roster-terms',
        heading: '名單與格位',
        blocks: [
          {
            t: 'glossary',
            items: [
              { term: 'Roster（名單）', def: '你的球隊在「某一天」的球員名單與每位球員所在的格位。每一天各有一份；改了某一天的陣容，會一路覆蓋到之後的每一天。' },
              { term: '先發守位', def: `C、1B、2B、3B、SS、CI、MI、LF、CF、RF、OF、Util、SP、RP、P。${LEGEND_TEXT.slotActive}。每個守位有幾格由聯盟設定決定。` },
              { term: 'CI／MI／OF／Util／P', def: 'CI 是一壘或三壘手資格、MI 是二壘或游擊手資格、OF 是左／中／右外野手任一資格；Util 是任何打者都能放的萬用格，P 是任何投手都能放的格位。守位資格怎麼來見「排陣容」一章。' },
              { term: 'BN（板凳）', def: `${LEGEND_TEXT.slotBench}。板凳沒有人數限制。` },
              { term: 'NA 格', def: `${LEGEND_TEXT.slotNa}一個聯盟最多 ${NA_SLOT_MAX} 格。` },
              { term: 'Active 名單', def: `除了 NA 格以外的所有格位（先發守位加板凳）。Active 格位合計最多 ${ACTIVE_ROSTER_MAX} 格。` },
              { term: '外籍球員（洋將、F）', def: `${LEGEND_TEXT.foreigner}。聯盟設定了「外籍球員名單上限」（含 NA 格）和「外籍球員 Active 上限」，超過的不能加入或換上先發。` },
            ],
          },
        ],
      },
      {
        id: 'status-terms',
        heading: '球員狀態與標籤',
        blocks: [
          {
            t: 'glossary',
            items: [
              { term: 'FA（自由球員）', def: LEGEND_TEXT.fa },
              { term: 'Waiver', def: `${LEGEND_TEXT.waiver}。球員被 Drop 之後，要先經過聯盟設定的「Waiver 期間」才能被自由加入；期間內要用申請的方式搶。Waiver 期間設成 0 天就是沒有 Waiver，釋出的球員立刻成為 FA。` },
              { term: 'Add／Drop', def: 'Add 是把 FA 或 Waiver 的球員加進你的名單，Drop 是把球員從名單釋出。聯盟設定了每週最多 Add 幾次。' },
              { term: '玩家暱稱／我的球員', def: `球員旁的標籤：「玩家暱稱」代表${LEGEND_TEXT.owned}；「我的球員」代表${LEGEND_TEXT.mine}。` },
              { term: 'NA／DR／NR 標籤', def: `NA：${LEGEND_TEXT.nonMajor}；DR：${LEGEND_TEXT.deregistered}；NR：${LEGEND_TEXT.unregistered}。` },
              { term: '今日先發標示', def: `數字：${LEGEND_TEXT.lineupNumber}；X：${LEGEND_TEXT.lineupAbsent}；V：${LEGEND_TEXT.startingPitcher}。` },
              { term: '比賽資訊', def: `${LEGEND_TEXT.gameTime}；${LEGEND_TEXT.gameFinal}；PPD 是${LEGEND_TEXT.gamePostponed}。` },
            ],
          },
          { t: 'note', tone: 'tip', text: '各頁的「名詞說明」（圖例）按鈕可以隨時打開上面這些說明，還會列出該聯盟計分的數據項目與中文名稱。' },
        ],
      },
      {
        id: 'scoring-terms',
        heading: '對戰與計分方式',
        blocks: [
          { t: 'glossary', items: [{ term: 'Matchup（對戰）', def: '賽季中每一週，你會和聯盟裡的一位對手對戰，比的是這一週雙方球員的成績。例行賽結束後排名靠前的隊伍進入季後賽。' }] },
          { t: 'p', text: '聯盟在建立時選擇計分方式，一共三種，差別在「勝負怎麼決定」與「戰績怎麼累計」：' },
          { t: 'scoringTypes' },
          { t: 'p', text: '三種計分方式都適用的規則：' },
          { t: 'list', items: SCORING_COMMON_RULES },
        ],
      },
      {
        id: 'league-terms',
        heading: '聯盟、選秀與季後賽',
        blocks: [
          {
            t: 'glossary',
            items: [
              { term: ROLE_LABELS['Commissioner'], def: ROLE_DESCRIPTIONS['Commissioner'] },
              { term: ROLE_LABELS['Co-Commissioner'], def: ROLE_DESCRIPTIONS['Co-Commissioner'] },
              { term: ROLE_LABELS['member'], def: `${ROLE_DESCRIPTIONS['member']}（聯盟成員）。這個網站裡「玩家」指聯盟成員，「球員」指棒球選手。` },
              { term: 'S型選秀', def: '輪到的玩家依序選球員，奇數輪從第 1 順位開始，偶數輪反過來從最後一位開始，所以順位靠後的人下一輪會連選兩個。這是預設的「選秀順位方式」。詳見「選秀」一章。' },
              { term: '順序選秀', def: '每一輪都照同一個順序（第 1 順位到最後一位），順位靠後的人每輪都要等到最後才選。是「選秀順位方式」的一種，建立聯盟時設定。' },
              { term: '盟主決定（選秀順位）', def: '第 1 輪的順序由盟主（與共同管理員）自己排，之後各輪依S型；盟主沒有排序時，系統預設用S型。是「選秀順位方式」的一種，建立聯盟時設定。' },
              { term: '季後賽（Playoffs）', def: '例行賽結束後，排名靠前的隊伍再比的淘汰賽。規模（幾隊、幾週）在建立聯盟時決定，例如「4 隊・2 週」。' },
              { term: '輪空（Bye）', def: '季後賽中某一隊這一輪不用比賽、直接晉級。' },
            ],
          },
        ],
      },
      {
        id: 'rating-terms',
        heading: '積分與等級',
        blocks: [
          {
            t: 'glossary',
            items: [
              { term: '積分', def: `每位玩家一個、跨聯盟共用的分數。新帳號從 ${GUIDE_FACTS_P4.startRating} 分開始，每週對戰結算後會上升或下降。詳見「積分與等級」一章。` },
              { term: '定位期', def: `前 ${GUIDE_FACTS_P4.provisionalGames} 場已結算的對戰。這段期間只顯示「定位中」與完成場數，還不會顯示等級。` },
              { term: '等級', def: '由積分對應出來的級別，由低到高是青銅、白銀、黃金、白金、鑽石，以名稱、顏色與圖示呈現。' },
            ],
          },
        ],
      },
    ],
  },

  // ══════════════════════════════════════════════════════════════════
  // 3. 加入聯盟
  //    依據：src/lib/server/domains/membership/service.js（joinLeague／getJoinStatus／getInviteLink）、
  //    src/lib/server/inviteCode.js、src/app/league/[leagueId]/join、src/app/invite/[inviteId]、
  //    src/app/public_league、src/lib/server/domains/leagueRead/service.js（listPublicLeagues）、
  //    src/components/leagueForm/labels.js（公開聯盟、審核、邀請權限）
  // ══════════════════════════════════════════════════════════════════
  {
    slug: 'join-league',
    title: '加入聯盟',
    summary: '用邀請連結、從公開聯盟頁，或接受管理員的直接邀請加入聯盟；以及「目前無法加入」的幾種原因。',
    sections: [
      {
        id: 'ways',
        heading: '三種加入方式',
        blocks: [
          {
            t: 'table',
            head: ['方式', '怎麼做', '需要審核嗎'],
            rows: [
              ['邀請連結', '向聯盟成員（或管理員）要邀請連結，開啟後按「加入聯盟」。', '不需要，直接加入'],
              ['公開聯盟頁', '從首頁的「加入公開聯盟」按鈕（或左側選單「我的聯盟」旁的人像圖示）進入公開聯盟頁，找到想加入的聯盟，進入後按「加入聯盟」。', '看聯盟設定：如果開啟「加入需管理員審核」，會變成「申請加入」，等管理員核准'],
              ['管理員直接邀請', '管理員邀請你之後，你會收到通知；開啟邀請頁按「接受邀請並加入」，或按「婉拒」。', '不需要，接受就加入'],
            ],
          },
          { t: 'p', text: '還沒登入就開啟加入頁，會先帶你去登入，登入完成後自動回到同一個加入頁。' },
        ],
      },
      {
        id: 'invite-link',
        heading: '邀請連結',
        blocks: [
          {
            t: 'list',
            items: [
              '連結裡的邀請碼每天（台灣時間）自動更新一次：隔天 00:00 之後，昨天的連結就失效，要向管理員或成員重新取得今天的連結。',
              '誰可以取得邀請連結由聯盟設定的「邀請權限」決定：「僅管理員」或「所有玩家都能邀請」。',
              '邀請碼只影響用連結加入；從公開聯盟頁加入不需要邀請碼。',
            ],
          },
          { t: 'note', tone: 'warn', text: '看到「這個邀請連結已經過期」代表碼已經換新，不是你的帳號有問題，請向聯盟管理員重新索取今天的連結。' },
        ],
      },
      {
        id: 'public',
        heading: '公開聯盟頁',
        blocks: [
          {
            t: 'p',
            text: '公開聯盟頁只會列出「還在選秀前」而且「有空位」的公開聯盟（管理員在聯盟設定開啟「公開聯盟」的才會出現）。管理員已經鎖定隊伍名單的聯盟，即使還有空位也不會列出。可以依計分方式、選秀時間篩選。',
          },
          {
            t: 'list',
            items: [
              '聯盟要求審核時，按「申請加入」只是送出申請；管理員或共同管理員核准後才會成為成員，在那之前加入頁會顯示「申請已送出」。',
              '被管理員邀請、但還沒回覆的人，會先占住一個名額，所以有些聯盟看起來有空位卻暫時不能公開加入，要等對方回覆或管理員取消邀請。',
            ],
          },
        ],
      },
      {
        id: 'blocked',
        heading: '看到「目前無法加入」的原因',
        blocks: [
          {
            t: 'table',
            head: ['畫面上的說法', '意思'],
            rows: [
              ['這個聯盟已經鎖定隊伍名單，管理員已不再開放加入。', '管理員已經按了「鎖定隊伍」，準備選秀，不能再加入。'],
              ['這個聯盟已經選秀完成或已開始，無法再加入新成員。', '聯盟的狀態已經不是「選秀前」。'],
              ['這個聯盟的隊伍名額已滿。', '成員人數已經到聯盟設定的隊伍數。'],
              ['剩下的名額已被邀請中的玩家預留。', '尚未回覆的邀請占住名額，請等對方回覆或請管理員取消邀請。'],
              ['這個聯盟不開放公開加入，需要邀請連結才能加入。', '聯盟沒有開啟「公開聯盟」，只能用邀請連結或管理員直接邀請。'],
              ['本賽季已停止加入聯盟', '建立表單「開始計分日」最晚可選的那一天已過：邀請連結、公開加入、申請與管理員核准都不再開放，首頁與選單的「加入公開聯盟」入口也會消失。下個賽季的週次建好後自動恢復。'],
            ],
          },
          { t: 'note', tone: 'tip', text: '加入成功後，聯盟會出現在左側選單的「我的聯盟」。如果你想自己建立聯盟，請看下一章「建立聯盟」。' },
          { t: 'links', items: [{ href: '/public_league', label: '前往公開聯盟頁' }, { href: '/guide/create-league', label: '下一章：建立聯盟' }] },
        ],
      },
    ],
  },

  // ══════════════════════════════════════════════════════════════════
  // 4. 建立聯盟
  //    依據：src/app/create_league、src/components/leagueForm/*（欄位名稱、說明、選項）、
  //    src/lib/shared/leagueSettingsSchema.js（預設值與選項）、draftSlots.js、startScoringOptions.js、
  //    src/app/api/league-settings/route.js（額度）、src/lib/server/createLeagueGate.js
  // ══════════════════════════════════════════════════════════════════
  {
    slug: 'create-league',
    title: '建立聯盟',
    summary: '建立聯盟前要準備什麼、每個設定欄位的意思與預設值、建立之後該做的事。',
    sections: [
      {
        id: 'before',
        heading: '建立前先知道',
        blocks: [
          {
            t: 'list',
            items: [
              '建立一個新聯盟會用掉 1 點「建立聯盟額度」；額度不足時建立頁會提示，並連到 Portaly 購買額度。續開聯盟不扣額度。',
              '如果建立失敗（寫入設定時出錯），已扣的額度會自動退回。',
              '管理員可以暫時關閉「建立新聯盟」，這時建立頁會顯示「管理員目前暫停開放建立聯盟」。',
              `賽季開打前約 ${F.createCutoffDays} 天（建立表單「開始計分日」最晚可選那一天的前 ${F.createCutoffDays} 天）起，會停止建立與續開聯盟：首頁與左側選單的建立入口會消失，直接開啟建立頁也只會看到停止說明。下個賽季的週次建好後自動恢復。`,
              '建立者自動成為聯盟的管理員，擁有全部權限。',
            ],
          },
          { t: 'note', tone: 'tip', text: '大部分設定建立之後仍可以到「聯盟設定」修改；選秀時間、開始計分日等和賽季日期有關的項目有各自的限制，下面的欄位說明有寫。' },
        ],
      },
      {
        id: 'steps',
        heading: '建立步驟',
        blocks: [
          {
            t: 'steps',
            items: [
              '從左側選單「我的聯盟」旁的「＋」（滑過會顯示「建立新聯盟」）開啟建立聯盟頁。',
              '依序填寫下面八個區塊的設定（每個欄位旁都有說明）；多數欄位已經有建議的預設值。',
              `計分方式選「積分制」時，要替每個計分項目設定權重（${F.weightMin} 到 ${F.weightMax}，最多小數一位，預設 ${F.weightDefault}）。`,
              '頁面下方會預覽整季的對戰週次；確認沒有紅字錯誤後按「建立聯盟」（想重填可以按「重設」）。',
              '建立完成後進入聯盟總覽，接著邀請成員（見「加入聯盟」一章）。',
            ],
          },
        ],
      },
      {
        id: 'fields',
        heading: '設定欄位說明',
        blocks: [
          { t: 'p', text: '下表的欄位名稱、說明與預設值直接取自建立頁，和你在畫面上看到的一致。' },
          { t: 'settings', sections: ['general', 'acquisitions', 'waivers', 'trading', 'roster', 'scoring', 'playoffs', 'league'] },
        ],
      },
      {
        id: 'rules',
        heading: '幾個容易踩到的限制',
        blocks: [
          {
            t: 'list',
            items: [
              `選秀時間：必須距離現在至少 ${MIN_LEAD_HOURS} 小時，而且比開季日早 ${F.draftDaysBeforeSeason} 天以上；只能選整點或半點；同一個時段最多 ${MAX_LEAGUES_PER_SLOT} 個聯盟選秀。選到客滿的時段會被要求改選其他時間。`,
              `開始計分日：只能從賽季前 ${START_OPTION_WEEKS} 週的第一天中選一個，而且必須是未來的日期。`,
              '積分制不能選比率型的數據（例如 AVG、ERA、WHIP、K/9）；從別種計分方式切換成積分制時，已選的比率型項目會自動移除。',
              '打者與投手的計分項目都至少要選一項；季後賽晉級隊數不能超過隊伍數；外籍球員 Active 上限不能大於名單上限。',
              `陣容守位：Active 格位（不含 NA）合計最多 ${ACTIVE_ROSTER_MAX} 格，NA 格最多 ${NA_SLOT_MAX} 格。`,
            ],
          },
        ],
      },
      {
        id: 'after',
        heading: '建立之後',
        blocks: [
          {
            t: 'steps',
            items: [
              '邀請成員加入，或把聯盟設為公開讓別人從公開聯盟頁加入。',
              '人數到齊後，到「聯盟設定」按「鎖定隊伍」。成員人數必須是偶數才能鎖定。',
              '產生選秀順序（見「選秀」一章），然後等選秀開始。',
            ],
          },
          { t: 'links', items: [{ href: '/create_league', label: '前往建立聯盟' }, { href: '/guide/draft', label: '下一章：選秀' }] },
        ],
      },
    ],
  },

  // ══════════════════════════════════════════════════════════════════
  // 5. 選秀
  //    依據：src/lib/server/domains/draft/service.js（initDraft、makePick）、autoLayout.js、
  //    supabase/migrations/20270126_draft_functions.sql（draft_init、draft_make_pick）、
  //    20261120_draft_autopick_unconditional.sql（draft_tick_league）、20261206_draft_autopick_2026.sql（draft_choose_player）、
  //    正式庫 auto_generate_draft_picks（唯讀確認）、src/app/league/[leagueId]/draft/page.js、league_settings/page.js
  // ══════════════════════════════════════════════════════════════════
  {
    slug: 'draft',
    title: '選秀',
    summary: '線上選秀的流程（順位方式：S型、順序、盟主決定）：鎖定隊伍、產生順序、調整順位、輪到你時怎麼選、時間到會怎樣、選完之後的陣容；選秀在線下進行時，管理員怎麼把結果手動登錄到網站。',
    sections: [
      {
        id: 'prepare',
        heading: '選秀前的準備（管理員）',
        blocks: [
          {
            t: 'steps',
            items: [
              '成員到齊後，到「聯盟設定」的「鎖定隊伍」，把開關打開。成員人數必須是偶數；鎖定後「刪除聯盟」「退出聯盟」按鈕會隱藏，需要時可以再解除鎖定。',
              '在「選秀管理」按「產生選秀順序」。按下時系統會把成員隨機排出第 1 輪的順位（選秀開始前 12 小時由系統自動產生的，第 1 輪也是隨機的，見下方說明），其他輪依聯盟設定的「選秀順位方式」排列：S型（預設，偶數輪反過來）、順序（每輪同一順序）、盟主決定（第 1 輪由盟主排，之後各輪依S型；盟主沒有排序時預設用S型）。總輪數等於聯盟設定裡所有非 NA 格位（先發守位加板凳）的格數合計。',
              '選秀開始前如果想調整順位，在「選秀管理」的順序預覽按「調整順位」，用 ▲▼ 調整第 1 輪的順序後按「儲存」：S型與盟主決定的其他輪會依S型連動，順序的其他輪照同一個順序。儲存後會通知所有成員；盟主決定的聯盟儲存後就視為「盟主已排定」。已經有球員被選走就不能再調整。',
              '確認選秀時間（建立聯盟時設定，可到聯盟設定修改）。',
            ],
          },
          {
            t: 'note',
            tone: 'info',
            text: `如果管理員沒有自己產生順序：在選秀開始前 ${F.draftAutoGenerateHours} 小時內，系統會替已鎖定隊伍、還沒有順序的聯盟自動產生（每 ${F.draftMaintenanceMinutes} 分鐘檢查一次）。自動產生會照聯盟設定的選秀順位方式（S型、順序、盟主決定），第 1 輪的順序是隨機的，不再依加入先後；順位方式是盟主決定、而盟主還沒排序時，預設用S型。自動產生之後，盟主仍然可以在選秀開始前用「調整順位」改第 1 輪的順序。`,
          },
          { t: 'note', tone: 'warn', text: '隊伍沒有鎖定就按「產生選秀順序」，會顯示「請先鎖定隊伍」。' },
        ],
      },
      {
        id: 'room',
        heading: '進入選秀室',
        blocks: [
          {
            t: 'list',
            items: [
              `選秀室在${F.draftRoomOpenHint}自動開放；在那之前打開，畫面會顯示「選秀室尚未開放」。`,
              '選秀室裡可以看到：倒數計時、目前輪到誰、近期與後續順位、可選的球員清單（可搜尋，也能依位置、球隊、本土／外籍、數據區間篩選與排序）、你的隊伍、所有人的陣容與選秀紀錄。',
              `選秀室採即時推送；連線中斷時畫面會提示並自動改用每 ${F.draftPollSeconds} 秒輪詢。`,
            ],
          },
        ],
      },
      {
        id: 'picking',
        heading: '輪到你時怎麼選',
        blocks: [
          {
            t: 'steps',
            items: [
              '畫面會標示「輪到你」；上一位選完時會提示「下一位就輪到你」。',
              '在球員清單找到想要的球員，按「選秀」。',
              '選完後系統立刻換下一位，並重新倒數。',
            ],
          },
          {
            t: 'list',
            items: [
              `每一順位的時間是聯盟設定的「每次選秀時限」再加 ${F.draftBufferSeconds} 秒緩衝（例如設定 1 分鐘，實際有 70 秒）。`,
              '被選走的球員不能重複選；還沒輪到你時按選秀會被拒絕（「還沒輪到你選秀」）。',
              '外籍球員受聯盟的「外籍球員 Active 上限」限制：你的外籍球員數量已經到上限時，不能再選外籍球員（清單上會標示「已達上限」）。',
              '「願望清單」（★）：先把想要的球員加進去，並排好順序。你沒有及時選人時，系統會優先從願望清單由上而下挑。',
            ],
          },
        ],
      },
      {
        id: 'timeout',
        heading: '時間到了沒選會怎樣',
        blocks: [
          {
            t: 'p',
            text: '倒數結束時，系統會替你自動選秀，不會跳過你：',
          },
          {
            t: 'steps',
            items: [
              '先看你的「願望清單」，選排在最前面、還沒被選走（且你還能選）的球員。',
              '清單沒人可選時，選排名最高的可選球員：排名是依你聯盟的計分項目，把各項數據的 Z 分數（相對於其他球員的表現）加總得到的；積分制會再乘上各項目的權重。數據區間用的是目前設定的賽季。',
              '你的外籍球員已達 Active 上限時，自動選秀會排除外籍球員。',
            ],
          },
          { t: 'note', tone: 'tip', text: '離開電腦之前，先把願望清單排好最保險；斷線或忘記回來時，系統也會照願望清單替你選。' },
        ],
      },
      {
        id: 'manual-entry',
        heading: '選秀在線下進行：手動登錄（管理員）',
        blocks: [
          { t: 'p', text: '如果大家想在線下（例如聚會時）選秀，建立聯盟或到「聯盟設定」時把「選秀方式」選成「手動登錄」，選完後由管理員把結果登錄到網站。手動登錄的聯盟不會有線上選秀室，也不會自動產生選秀順序。' },
          {
            t: 'steps',
            items: [
              `設定「登錄期限」：只選日期，當天 23:59 截止，最晚是開始計分日前 ${F.manualDeadlineMinDays} 天（選秀後的 Waiver 期間較長時會再往前）。過了期限仍可登錄，只是會一直收到提醒。`,
              '成員到齊後，在「聯盟設定」把隊伍名單鎖定（成員人數必須是偶數）。',
              '到「選秀」頁按「開始登錄」。系統會隨機排出第 1 輪的順序，其他輪依「選秀順位方式」排列；開始後會通知所有成員，隊伍名單與選秀相關設定就不能再改。',
              '依線下的結果，替每一隊每一輪選一位球員，可以分次「儲存草稿」。只有管理員和共同管理員看得到草稿內容，其他成員只看得到「登錄中」。',
              '每隊人數要剛好等於總輪數，同一位球員不能出現兩次，外籍球員不能超過聯盟的上限；有問題的格子會標紅，存不進去。',
              '全部填好後按「預覽並送出」，確認每一隊的名單，勾選「我了解送出後無法修改」再按「確認送出」。送出後選秀就完成，陣容直接建立，並通知所有成員。',
            ],
          },
          {
            t: 'list',
            items: [
              `開始計分日前 ${F.manualHardStopDays} 天起不能再送出，請在那之前完成；來不及時請聯絡網站管理員。`,
              `還沒送出時，系統每天 ${F.offlineReminderTime} 會提醒管理員與共同管理員：登錄期限前 3 天、前 1 天、當天，期限過後第 2、4、6 天，以及不能送出的前一天與當天。`,
              '多位管理員同時登錄時，後儲存的人會看到「其他管理員已經更新了草稿」，畫面會載入最新版本，剛才沒有儲存的內容不會保留。',
              '要重來時可以按「放棄草稿」：草稿內容與第 1 輪順序都會刪除，之後可以重新開始登錄，也可以再次解除鎖定隊伍名單。',
              '送出後網站上沒有修改選秀結果的功能，需要更正請聯絡網站管理員。',
            ],
          },
        ],
      },
      {
        id: 'after',
        heading: '選完之後',
        blocks: [
          {
            t: 'list',
            items: [
              '選到的球員會自動排進陣容：盡量讓最多人排在先發守位上，放不下的都放板凳（BN，沒有人數限制）。',
              '選秀結束後，到「陣容」頁可以自己調整（見下一章「排陣容」）。',
            ],
          },
          { t: 'links', items: [{ href: '/guide/roster', label: '下一章：排陣容' }] },
        ],
      },
    ],
  },

  // ══════════════════════════════════════════════════════════════════
  // 6. 排陣容
  //    依據：src/lib/server/domains/roster/service.js（moveRoster、drop）、
  //    src/app/league/[leagueId]/roster/page.js（鎖定判斷、Start Active、守位資格說明）、roster/MoveModal.js、
  //    src/lib/shared/rosterSlots.js、legendTerms.js、supabase/migrations/20261207_position_eligibility_2026_2027.sql
  // ══════════════════════════════════════════════════════════════════
  {
    slug: 'roster',
    title: '排陣容',
    summary: '每天怎麼換先發與板凳、比賽開打後的鎖定規則、守位資格、NA 格，以及「排出今日最佳陣容」。',
    sections: [
      {
        id: 'basics',
        heading: '基本觀念',
        blocks: [
          {
            t: 'list',
            items: [
              `陣容以「日」為單位。${LEGEND_TEXT.slotActive}；${LEGEND_TEXT.slotBench}；NA 格放非一軍球員，數據不列入計分。`,
              '你改某一天的陣容時，系統會把整份陣容改成那樣、一路覆蓋到之後的每一天；所以平常只要在今天排好，之後的日子會沿用。',
              '過去的日期不能改。可以往後調整未來幾天的陣容。',
              '每週的 Add 次數與投球局數會顯示在陣容頁上方（「這一週的 Add 次數 / 上限」「這一週的投球局數 / 每週最低要求」）。',
            ],
          },
          { t: 'p', text: SCORING_COMMON_RULES[1] },
        ],
      },
      {
        id: 'move',
        heading: '怎麼移動球員',
        blocks: [
          {
            t: 'steps',
            items: [
              '到聯盟的「陣容」頁，用上方的日期切換選要排的那一天。',
              '點球員（或點空格「點擊選擇球員放入此位置」），選要移到的格位。',
              '目標格已經有人時，會請你選擇和誰交換；被換下來的球員如果不能放到你原本的格位，就會退到板凳。',
              '畫面顯示「陣容已更新」就完成了。',
            ],
          },
          {
            t: 'list',
            items: [
              '球員只能放進他有「守位資格」的格位（見下面）；Util 打者都能放，P 投手都能放；板凳每個人都能放。',
              '每個先發格位有人數上限（聯盟設定）。有人同時操作造成格位剛好被填滿時，會提示重新整理後再試一次。',
            ],
          },
        ],
      },
      {
        id: 'lock',
        heading: '比賽開打後的鎖定',
        blocks: [
          {
            t: 'p',
            text: '以「今天」的陣容為準，球員所屬球隊的比賽開打之後：',
          },
          {
            t: 'table',
            head: ['想做的事', '開打後能不能做'],
            rows: [
              ['移動先發格位上的球員', '不能（「比賽開打後，不能移動先發球員」）'],
              ['把板凳球員換上先發', '不能（「比賽開打後，不能把板凳球員換上先發」）'],
              ['板凳與 NA 之間互換', '可以'],
              ['Drop 先發格位上的球員', '不能'],
              ['調整還沒開打的球隊的球員', '可以'],
              ['比賽延賽（PPD）的球員', '不鎖定，照常可以調整'],
            ],
          },
          { t: 'note', tone: 'warn', text: '要讓某位球員先發，請在他的球隊開賽前就把他放上先發格；開賽之後就來不及了。明天以後的陣容不受今天的鎖定影響。' },
        ],
      },
      {
        id: 'eligibility',
        heading: '守位資格怎麼來',
        blocks: [
          { t: 'p', text: '守位資格看 2026 與 2027 兩個球季的例行賽（一軍、二軍都算，春訓不算；春訓的起訖日期以實際公告為準，確定後才會調整計算範圍）：' },
          {
            t: 'table',
            head: ['格位', '資格條件'],
            rows: [
              ['C、1B、2B、3B、SS、LF、CF、RF', `在該守位出賽 ${F.batterPositionGames} 場（含）以上`],
              ['OF', '有 LF、CF 或 RF 任一資格'],
              ['CI', '有 1B 或 3B 資格'],
              ['MI', '有 2B 或 SS 資格'],
              ['Util', '所有打者'],
              ['SP', `先發登板 ${F.spStarts} 場（含）以上`],
              ['RP', `後援登板 ${F.rpAppearances} 場（含）以上`],
              ['P', '所有投手'],
            ],
          },
          { t: 'p', text: '陣容頁裡也有「守位資格規則」的說明可以隨時查看。' },
        ],
      },
      {
        id: 'na',
        heading: 'NA 格',
        blocks: [
          {
            t: 'list',
            items: [
              LEGEND_TEXT.slotNa,
              '一軍（MAJOR）身分的球員不能移到 NA 格（「這位球員是一軍（MAJOR）身分，不能移到 NA」）。',
              `一個聯盟的 NA 格最多 ${NA_SLOT_MAX} 格，且不佔 Active 名單名額。`,
              '聯盟設定「允許直接加入 NA 格」開啟時，從 Waiver 或 FA 加入的非一軍球員可以直接放進 NA 格（NA 格有空位時）。',
            ],
          },
        ],
      },
      {
        id: 'start-active',
        heading: '一鍵排出今日最佳陣容',
        blocks: [
          {
            t: 'p',
            text: '陣容頁有「排出今日最佳陣容」按鈕（Start Active），幫你一次排好今天的先發：',
          },
          {
            t: 'list',
            items: [
              '用守位資格做配對，盡量讓最多的球員排在先發格位；同一位球員會先考慮他目前所在的格位，其次才依專屬守位 → CI／MI／OF → Util／P 的順序挑格位（為了讓最多人先發，必要時仍會調整他的格位）。',
              '誰優先先發：先看有比賽而且確定先發的（投手在今日先發名單、打者在今日打序裡），其次是「有比賽」的，再其次是球隊已公布先發但他不在名單裡的打者，沒比賽的最後。',
              '已經開打而被鎖定的先發球員不會被動到；NA 格的球員不會被排上來。',
              '排完會顯示「已排出今日最佳陣容」；本來就是最佳陣容時顯示「已經是最佳陣容」。',
            ],
          },
          { t: 'note', tone: 'tip', text: '先發名單通常在賽前才公布，想吃到最新的先發資訊，可以在比賽開始前再按一次。' },
          { t: 'links', items: [{ href: '/guide/glossary', label: '回名詞表' }, { href: '/guide', label: '回教學目錄' }] },
        ],
      },
    ],
  },

  // 第 2 期（章節 7–10）：內容在 guideContentPhase2.js
  ...GUIDE_CHAPTERS_P2,

  // 第 3 期（章節 11–15）：內容在 guideContentPhase3.js
  ...GUIDE_CHAPTERS_P3,

  // 第 4 期（章節 16：積分與等級簡介）：內容在 guideContentPhase4.js
  ...GUIDE_CHAPTERS_P4,
]

// 還沒寫的章節，目錄頁只列標題當「即將推出」（目前十六章都寫完了，是空陣列；有新章節規劃時再放標題進來）
export const GUIDE_UPCOMING = GUIDE_UPCOMING_AFTER_P3

export const guideSlugs = () => GUIDE_CHAPTERS.map((c) => c.slug)
export const getGuideChapter = (slug) => GUIDE_CHAPTERS.find((c) => c.slug === slug) || null

/** 上一章、下一章（沒有就是 null） */
export function guideNeighbors(slug) {
  const i = GUIDE_CHAPTERS.findIndex((c) => c.slug === slug)
  if (i < 0) return { prev: null, next: null }
  return { prev: GUIDE_CHAPTERS[i - 1] || null, next: GUIDE_CHAPTERS[i + 1] || null }
}

// 通用提示：用到的共用資料放這裡匯出，方便頁面與測試取用
export { SCORING_TYPE_INFO }
