// 站內使用教學第 2 期（章節 7–10）：Waiver 與自由球員、交易、對戰與計分、排名與同分判定。
// 原則同 guideContent.js（見 issue #418）：規則以「現行程式行為」為準；能引用共用資料的就引用，不手抄第二份；
// 只存在伺服器程式（程式碼或資料庫函式）裡的數字放在下面的 GUIDE_FACTS_P2，
// tests/guide-content-phase2.test.mjs 會對照原始碼，數字被改掉測試就會失敗。
import { defaultSettings } from './leagueSettingsSchema.js'
import { SCORING_COMMON_RULES } from './scoringTypes.js'
import { LEGEND_TEXT } from './legendTerms.js'
import { WAIVER_FAIL_REASONS, waiverStatusText, parseWaiverDays } from './waiver.js'
import { MAX_TRADE_PLAYERS_PER_SIDE } from './tradeValidation.js'
import { tieBreakSteps, TIE_RECURSION } from './tieBreakSteps.js'

// 預設值一律取自建立聯盟表單的預設設定，換預設值不用回來改教學
const DEFAULTS = defaultSettings()
const daysOf = (v) => parseInt(String(v), 10)
export const GUIDE_DEFAULTS_P2 = {
  waiverDays: parseWaiverDays(DEFAULTS.waivers['Waiver Players Time']), // 2
  postDraftWaiverDays: parseWaiverDays(DEFAULTS.waivers['Post Draft Waiver Time']), // 1
  maxAddsPerWeek: DEFAULTS.acquisitions['Max Acquisitions per Week'], // '6'
  tradeReview: DEFAULTS.trading['Trade Review'], // League votes
  tradeRejectDays: daysOf(DEFAULTS.trading['Trade Reject Time']), // 2
  tradeRejectPercent: DEFAULTS.trading['Trade Reject percentage needed'], // '50%'
  minInnings: DEFAULTS.roster['Min Innings pitched per team per week'], // '20'
}
const D = GUIDE_DEFAULTS_P2

// 只存在伺服器程式裡的規則數字
export const GUIDE_FACTS_P2 = {
  waiverCycleMinutes: 10, // pg_cron waiver-cycle：supabase/migrations/20261213_run_waiver_cycle.sql（*/10）
  waiverClearHour: 1, // run_waiver_cycle：台灣 01:00 之後才把沒人申請的 Waiver 球員轉成 FA
  waiverOffsetDays: 1, // 解凍日 ＝ 釋出當天 ＋ Waiver 天數 ＋ 1（addDrop.js、roster/service.js、process_daily_waivers）
  tradeCycleMinutes: 5, // pg_cron trade-cycle：supabase/migrations/20261214_consolidate_cron_jobs.sql（*/5）
  tradeHistoryHours: 48, // trade/service.js listTradesForViewer：被拒絕、取消與已結束的交易只顯示 48 小時
  maxTradePlayersPerSide: MAX_TRADE_PLAYERS_PER_SIDE, // src/lib/shared/tradeValidation.js
  matchupRolloverTime: '00:02', // pg_cron matchup-rollover：換日結算
  boxPollPre: 5, // BoxModeBar.js：賽前 5／比賽中 3／賽後 5／暫停 15 分鐘
  boxPollLive: 3,
  boxPollPost: 5,
  boxPollStalled: 15,
  weightMin: -10, // 積分制權重範圍（scoringTypes.js 的說明文字）
  weightMax: 10,
}
const G = GUIDE_FACTS_P2

const reasonRow = (status, explain) => [waiverStatusText(status), explain]

export const GUIDE_CHAPTERS_P2 = [
  // ══════════════════════════════════════════════════════════════════
  // 7. Waiver 與自由球員
  //    依據：src/lib/server/domains/roster/addDrop.js、service.js（dropPlayer、addWaiverClaim）、
  //    src/hooks/usePlayerTransactions.js、src/components/WaiverModal.js、src/lib/shared/waiver.js、
  //    supabase/migrations/20270139_acquisition_window.sql（process_daily_waivers）、20270136（run_waiver_cycle）、
  //    20261206_draft_roster_layout.sql（選秀後的 Waiver 設定）
  // ══════════════════════════════════════════════════════════════════
  {
    slug: 'waiver',
    title: 'Waiver 與自由球員',
    summary: 'FA 與 Waiver 的差別、怎麼加人與 Drop、送出與管理 Waiver 申請，以及系統怎麼決定誰拿到球員。',
    sections: [
      {
        id: 'status',
        heading: '球員的三種狀態',
        blocks: [
          {
            t: 'table',
            head: ['狀態', '意思', '你能做什麼'],
            rows: [
              ['FA', LEGEND_TEXT.fa, '到「球員」頁按綠色「+」，立刻加入'],
              ['Waiver', LEGEND_TEXT.waiver, '按黃色「+」送出 Waiver 申請，在解凍日由系統依順位處理'],
              ['已在名單', LEGEND_TEXT.owned, '自己的球員可以調整或 Drop；別人的球員只能提出交易'],
            ],
          },
          {
            t: 'list',
            items: [
              '「球員」頁可以用篩選看「市場（FA + Waiver）」或只看「Waivers」；Waiver 球員的標籤會顯示解凍日（例如 Waiver 12/25）。',
              `選秀結束後，沒被選走的球員會先全部進入 Waiver；解凍日是選秀結束當天，加上聯盟設定的「選秀後 Waiver 期間」（預設 ${D.postDraftWaiverDays} 天），再加 ${G.waiverOffsetDays} 天。`,
              `球員被 Drop 之後會進入 Waiver，解凍日是 Drop 當天加上「Waiver 期間」（預設 ${D.waiverDays} 天），再加 ${G.waiverOffsetDays} 天。Waiver 期間設成 0 天，就是沒有 Waiver，釋出的球員直接變 FA。`,
            ],
          },
        ],
      },
      {
        id: 'add',
        heading: '加入自由球員（FA）',
        blocks: [
          {
            t: 'steps',
            items: [
              '到聯盟的「球員」頁，找到 FA 球員，按他那一列的綠色「+」（或在球員詳細視窗按加入）。',
              '畫面會跳出「加入球員」視窗，顯示「加入位置」：預設放板凳（BN）；聯盟開啟「允許直接加入 NA 格」、他不是一軍球員、而且 NA 格有空位時，會直接放進 NA 格。',
              '按「確認加入」。加入立刻生效，不用等排程。',
            ],
          },
          {
            t: 'list',
            items: [
              `加入會受這些上限限制，超過時會直接告訴你原因：「本週異動次數已達上限」、「球員總數已超過上限」、「先發人數已超過上限」、「外籍球員名單人數已超過上限」、「外籍球員先發人數已超過上限」。名單已滿時，需要先 Drop 一位球員，或在同一個畫面選擇要 Drop 誰。`,
              `「每週最多 Add 次數」是聯盟設定（預設 ${D.maxAddsPerWeek} 次，也可以設成「不限」）。直接加入 FA 與 Waiver 申請成功都算一次 Add；Drop 和交易不算。次數用「異動週」重設，目前的使用次數顯示在戰績表的「本週 Add 次數」欄與陣容頁上方。`,
              '被淘汰的隊伍（聯盟設定「鎖定已淘汰隊伍」開啟時）不能再加人或 Drop。',
            ],
          },
        ],
      },
      {
        id: 'drop',
        heading: 'Drop 球員',
        blocks: [
          {
            t: 'steps',
            items: [
              '在「陣容」頁點要釋出的球員，選 Drop，確認視窗按「確認 Drop」。',
              '也可以在加入新球員時同時選一位要 Drop 的球員，一次完成。',
            ],
          },
          {
            t: 'table',
            head: ['情況', '球員去哪裡'],
            rows: [
              ['同一天加入、同一天 Drop', '直接變 FA（不進 Waiver）'],
              ['Waiver 期間設成 0 天', '直接變 FA'],
              ['其他情況', `進入 Waiver，解凍日是 Drop 當天加上 Waiver 天數再加 ${G.waiverOffsetDays} 天；畫面會顯示「球員已移到 Waiver」`],
            ],
          },
          {
            t: 'note',
            tone: 'warn',
            text: '先發格位上的球員，所屬球隊的比賽開打之後就不能 Drop（畫面會提示「比賽已開打，且他在先發陣容中」，板凳與 NA 格上的球員不受影響）；正在處理中的交易裡的球員也不能 Drop（「正在處理中的交易裡，無法 Drop」）。',
          },
        ],
      },
      {
        id: 'claim',
        heading: '送出 Waiver 申請',
        blocks: [
          {
            t: 'steps',
            items: [
              '到「球員」頁，找到 Waiver 球員，按黃色「+」。',
              '「申請 Waiver」視窗可以（選填）指定「申請成功時，要 Drop 哪位球員」；不想 Drop 任何人就選「不Drop任何球員（只 Add 此球員）」。',
              '按「送出申請」。申請不會立刻生效，要等到這位球員的解凍日由系統處理。',
            ],
          },
          {
            t: 'list',
            items: [
              '只有 Waiver 中的球員才能申請；FA 請直接加入（「這位球員已經是自由球員（FA），請直接 Add，不用申請 Waiver」），已在別人名單上的球員也不能申請。',
              '解凍日當天就不能再送出新申請（「今天是這位球員的 Waiver 處理日，已不能再申請」），要在解凍日之前申請。',
              '同一位球員可以送出多筆申請，但要搭配不同的 Drop 對象（完全相同的申請會被擋下，請換一個 Drop 對象或先取消舊的）；其中一筆成功後，其他筆不會再成功。',
              '申請送出時還不會檢查名單人數，要到處理當下才檢查（見下面系統怎麼處理那一節的說明）。',
            ],
          },
        ],
      },
      {
        id: 'manage',
        heading: '管理你的 Waiver 申請',
        blocks: [
          {
            t: 'p',
            text: '陣容頁上方的「Waiver」按鈕會打開「Waiver 申請」視窗：',
          },
          {
            t: 'list',
            items: [
              '申請依「處理日期」分組。同一個處理日期的多筆申請，可以用 ▲▼（「提高優先順序」「降低優先順序」）調整你自己的優先順序，系統會依這個順序一筆一筆試。',
              '還沒處理的申請可以按「取消」撤回；取消後，同一天剩下的申請順序會自動重新編號。',
              '處理完的申請會顯示結果；展開「這位球員今天的其他申請」可以看到其他玩家的申請與各自的 Waiver 順位，搞清楚為什麼輸給誰。',
            ],
          },
          {
            t: 'table',
            head: ['申請結果', '代表什麼'],
            rows: [
              [waiverStatusText('pending'), '還沒到處理日，或還沒輪到處理'],
              [waiverStatusText('Success'), '球員已加入你的名單（有指定 Drop 的話，那位球員已釋出）'],
              reasonRow('Fail (Low Priority)', '同一位球員有順位更前面的玩家先拿到了'),
              reasonRow('Fail (Roster Limit)', '處理當下加入後名單人數、先發人數或外籍名額會超過上限；可以換一個 Drop 對象再試'),
              reasonRow('Fail (Weekly Add Limit)', '本週 Add 次數已經用完；這位玩家當天剩下的申請也都不成立'),
              reasonRow('Fail (Player Not Owned)', '指定要 Drop 的球員已經不在你的陣容（例如已被 Drop 或交易走）'),
              reasonRow('Fail (Player Locked in Trade)', '要 Drop 的球員目前在待處理的交易裡，被鎖定'),
              reasonRow('Fail (Major on NA)', '你的 NA 格放了一軍球員，當天所有申請都不成立；先把他移出 NA 格'),
              reasonRow('Fail (Eliminated)', '你的隊伍已被淘汰（且聯盟設定「鎖定已淘汰隊伍」開啟）'),
              reasonRow('Fail (Expired)', '過了處理日仍沒被處理'),
            ],
          },
        ],
      },
      {
        id: 'process',
        heading: '系統怎麼處理（誰拿到球員）',
        blocks: [
          {
            t: 'list',
            items: [
              `處理時間：解凍日當天台灣時間 00:00 起，系統每 ${G.waiverCycleMinutes} 分鐘檢查一次，把當天要處理的申請全部跑完。`,
              '順序看「Waiver 順位」（在總覽的「戰績排行」表格有一欄「Waiver 順位」）：數字小的先。聯盟剛開始時，順位是選秀第 1 輪順位的倒過來（最後一位選秀的人順位最前）。',
              '每一輪裡，每位玩家最多成功一筆：系統依 Waiver 順位輪流處理每位玩家，每位玩家再依你設定的「優先順序」一筆一筆試，失敗就試下一筆，成功就換下一位玩家。',
              '成功之後，這位玩家的 Waiver 順位會排到最後；其他玩家對同一位球員的申請，會標成「順位低於其他玩家」。',
              '處理當下，還會再檢查一次：本週 Add 次數、名單人數、先發人數、外籍名額（加入與 Drop 之後的結果）、要 Drop 的球員是否還在、是否在交易中、NA 格有沒有一軍球員。有任何一項不符，這筆申請失敗，系統接著試你的下一筆（本週 Add 次數用完是例外，那一天你剩下的申請都會失敗）。',
            ],
          },
          {
            t: 'note',
            tone: 'info',
            text: `沒有人申請的 Waiver 球員，會在解凍日當天台灣時間凌晨 ${G.waiverClearHour} 點以後、下一輪排程跑到時變成 FA（「球員」頁的說明寫約 1:10）。變成 FA 之後，大家可以直接加入，先搶先贏。`,
          },
          {
            t: 'note',
            tone: 'tip',
            text: '想拿到熱門的 Waiver 球員：在解凍日之前就送出申請；順位低的話，可以多送幾筆不同 Drop 對象的申請，避免因名單已滿而失敗。',
          },
        ],
      },
    ],
  },

  // ══════════════════════════════════════════════════════════════════
  // 8. 交易
  //    依據：src/lib/server/domains/trade/service.js、src/lib/shared/tradeValidation.js、tradeDeadline.js、
  //    src/components/MyTradesModal.js、TradeProposalDialog.js、supabase/migrations/20270136_waiver_trade_settlement.sql
  //    （process_accepted_trades）、20270119_db_hardening.sql（trade_add_veto）、labels.js（交易設定）
  //    ※ 球員交易（本章）和聯盟經理轉讓（/transfer/[requestId]，由 Commissioner 把隊伍交給別人）是兩件不同的事。
  // ══════════════════════════════════════════════════════════════════
  {
    slug: 'trades',
    title: '交易',
    summary: '怎麼提出交易、對方怎麼回應、否決與審核期、什麼時候才會成立，以及交易被取消的原因。',
    sections: [
      {
        id: 'flow',
        heading: '交易的流程',
        blocks: [
          {
            t: 'steps',
            items: [
              '你提出交易（雙方各選要交換的球員）。',
              '對方在「交易」視窗按「接受交易」或「拒絕」；你也可以在對方回應前按「取消申請」撤回。',
              '對方接受後，交易進入審核期（見下面的否決與審核）。',
              `審核期過後，系統每 ${G.tradeCycleMinutes} 分鐘檢查一次，沒被否決就正式換人，狀態變成「已執行」。`,
            ],
          },
          { t: 'note', tone: 'info', text: '球員交易是兩位玩家之間交換球員。和它不同的是聯盟經理轉讓：由管理員把一支隊伍交給另一位使用者，不在這一章範圍。' },
        ],
      },
      {
        id: 'propose',
        heading: '提出交易',
        blocks: [
          {
            t: 'steps',
            items: [
              '到「球員」頁，點對方隊上的球員打開詳細視窗，按「提出交易」（球員列表上也有「Trade（提出交易）」的入口）。',
              '「交易提案」視窗先選球員：「我方球員」選你要送出的，「對方球員」選你想要的。',
              '按「下一步：比較數據」，可以依今天、近 7 天或賽季等區間比較雙方球員的數據。',
              '確認沒問題後按「送出交易」。畫面會顯示「交易提案已送出！」。',
            ],
          },
          {
            t: 'list',
            items: [
              `雙方每邊最多 ${G.maxTradePlayersPerSide} 位球員，兩邊合計至少要有一位；球員必須分別在各自的名單上，不能和自己交易。`,
              '收到的球員會先放在 Active（BN）格，再自己調整位置。',
              '提案會先檢查陣容：交易後如果雙方的名單人數、先發人數或外籍名額超過上限，會出現「交易檢查未通過」並說明原因，需要先調整陣容。',
              '已經超過聯盟設定的「交易截止日」，就不能再提出或接受交易（「已超過交易截止日，無法再提出交易」）。',
              '被淘汰的隊伍（聯盟設定「鎖定已淘汰隊伍」開啟時）不能參與交易。',
              '正在交易中的球員在名單上會顯示鎖頭（「這位球員正在交易中，已鎖定」），不能 Drop。',
            ],
          },
        ],
      },
      {
        id: 'respond',
        heading: '收到交易提案時',
        blocks: [
          {
            t: 'list',
            items: [
              '陣容頁的「交易」按鈕上會有紅色數字，代表進行中的交易數量（過了交易截止日，這個按鈕就不再顯示）。',
              '打開「交易」視窗，看雙方球員與數據，決定「接受交易」或「拒絕」。',
              '「待回應」的交易只有提案雙方看得到；被拒絕或取消的交易也只有雙方看得到，而且只保留 48 小時。',
            ],
          },
        ],
      },
      {
        id: 'veto',
        heading: '否決與審核期',
        blocks: [
          {
            t: 'p',
            text: `對方接受後，交易不會馬上成立，要先經過審核期。審核方式與期限由聯盟設定決定（建立聯盟時的「交易設定」）：`,
          },
          {
            t: 'table',
            head: ['設定', '預設', '說明'],
            rows: [
              ['交易審核方式', '聯盟投票', '可選「聯盟投票」「管理員審核」「不審核」'],
              ['否決期限', `${D.tradeRejectDays} 天`, '對方接受後，等這麼久才會執行（可選 1、2、3 天）；選「不審核」就沒有審核期，下一輪排程就執行'],
              ['否決所需比例', D.tradeRejectPercent, '「聯盟投票」時，達到這個比例的玩家投否決票，交易就被取消（可選 10% 到 100%）'],
            ],
          },
          {
            t: 'list',
            items: [
              '「聯盟投票」：審核期內，聯盟裡不是這筆交易當事人的所有玩家，都可以在「交易」視窗按「投否決票」（每人一票，要再確認一次）。否決票數達到（成員數 × 否決所需比例）就取消，狀態變成「已否決」。',
              '交易的雙方不能否決自己的交易。',
              '「管理員審核」：只有管理員（Commissioner，不含共同管理員）看得到並能按「投否決票」。管理員按下後，在確認視窗按「確認否決」，這筆交易就會立即取消，狀態變成「已否決」，不用等審核期結束。管理員沒有否決的話，審核期結束後的下一輪排程會照常成立。',
              '交易視窗會顯示目前的否決票數（「聯盟投票」時還會顯示門檻）。',
              '交易視窗顯示的「預計執行時間」是最早的時間：實際會在這個時間之後的下一輪排程才換人。',
            ],
          },
        ],
      },
      {
        id: 'result',
        heading: '交易什麼時候成立、什麼情況會被取消',
        blocks: [
          {
            t: 'p',
            text: '審核期結束後，系統才實際換人，並且逐項重新檢查；任何一項不符，這筆交易不會執行：',
          },
          {
            t: 'table',
            head: ['狀態', '原因'],
            rows: [
              ['已執行', '通過所有檢查，球員已經換到對方名單，從這一天一路改到季末'],
              ['已否決', '「聯盟投票」：否決票數達到門檻；「管理員審核」：管理員按了否決（立即取消，不用等審核期結束）'],
              ['已取消：已過交易截止日', '審核期結束時，已經超過聯盟設定的交易截止日（截止日當天還可以，過了當天就不行）'],
              ['已取消：球員持有人已改變', '交易名單裡有球員在這段期間被 Drop 或轉走，已經不屬於原本提案的一方'],
              ['已取消：陣容有一軍球員放在 NA 格', '交易雙方的 NA 格有一軍球員，要先移出才能交易'],
              ['已取消：陣容超過上限', '換人之後某一方的名單人數、先發人數或外籍名額會超過上限'],
            ],
          },
          {
            t: 'list',
            items: [
              '交易涉及的球員如果今天一軍的比賽已經開打，系統會先暫緩，等下一輪排程再執行。',
              '已拒絕、已取消的交易，狀態會顯示在「交易」視窗裡 48 小時。',
            ],
          },
        ],
      },
    ],
  },

  // ══════════════════════════════════════════════════════════════════
  // 9. 對戰與計分
  //    依據：src/lib/shared/scoringTypes.js（計分方式說明）、src/app/league/[leagueId]/matchups/page.js、
  //    src/components/BoxModeBar.js、src/lib/shared/leagueSettingsSchema.js、src/lib/shared/cronJobInfo.js（對戰換日結算）、
  //    supabase 的 update_matchup_scores／matchup-rollover
  // ══════════════════════════════════════════════════════════════════
  {
    slug: 'matchups',
    title: '對戰與計分',
    summary: '每週對戰怎麼排、三種計分方式怎麼算勝負、比賽數據什麼時候進來、即時數據怎麼用。',
    sections: [
      {
        id: 'weekly',
        heading: '每週對戰',
        blocks: [
          {
            t: 'list',
            items: [
              '選秀完成後，系統會自動產生整季的對戰表（循環賽：每一週你和聯盟裡的另一隊對戰）。在那之前，對戰頁會顯示「對戰表會在選秀完成後自動產生。」',
              '到聯盟的「對戰」頁，用「上一週」「下一週」切換週次。「對戰」是全聯盟的對戰，「我的對戰」只看你自己的。',
              '每一週的種類會標在週次旁：「例行賽」；「補賽週」排在季後賽之前，用來補打延賽；「季後賽」；「準備週」排在季後賽之後。',
              '每一場對戰有兩個部分：「項目比較」（各計分項目的比數）與「球員數據」（每位先發球員貢獻的數字）。',
            ],
          },
          {
            t: 'p',
            text: `${LEGEND_TEXT.slotActive}；${LEGEND_TEXT.slotBench}；NA 格的球員數據不列入計分。換句話說，一天的成績是看那一天你放在先發格位上的球員，所以每天的陣容都很重要。`,
          },
        ],
      },
      {
        id: 'scoring',
        heading: '三種計分方式怎麼算勝負',
        blocks: [
          { t: 'p', text: '聯盟建立時選定計分方式，之後不能再改。每種方式怎麼計分、怎麼決定勝負、戰績怎麼累計，下面直接列出（內容與聯盟設定畫面上的 i 說明是同一份）：' },
          { t: 'scoringTypes' },
        ],
      },
      {
        id: 'rules',
        heading: '共同的計分規則',
        blocks: [
          {
            t: 'list',
            items: [
              SCORING_COMMON_RULES[0],
              `${SCORING_COMMON_RULES[1]}每週最低投球局數是聯盟設定（預設 ${D.minInnings} 局，可選 0 到 50 局；設 0 就是不設下限）。目前的投球局數顯示在陣容頁上方。`,
              SCORING_COMMON_RULES[2],
              `積分制的項目權重可以設 ${G.weightMin} 到 ${G.weightMax}，負數代表扣分。`,
            ],
          },
        ],
      },
      {
        id: 'data',
        heading: '比賽數據什麼時候進來',
        blocks: [
          {
            t: 'list',
            items: [
              '成績來自中華職棒官方的比賽紀錄，賽後登錄到網站（後台登錄）之後，才會計入對戰比分。所以賽後比分會有一點延遲，這是正常的。',
              '賽後短時間內官方可能更正紀錄，數字有可能小幅調整。',
              `每週的勝負要到換日才會定案：台灣日期換日後（約 ${G.matchupRolloverTime}），系統把上一週的對戰結算並刷新排名；另外每小時整點也會重新計算進行中對戰的比分。`,
            ],
          },
          { t: 'note', tone: 'info', text: '本週還沒結束時，比分會跟著更新，但那只是目前比分，勝負要等這週結束才確定。' },
        ],
      },
      {
        id: 'live',
        heading: '即時數據',
        blocks: [
          {
            t: 'p',
            text: '想在比賽進行中就看到比分，可以在對戰頁（與陣容頁）打開「即時數據」開關：',
          },
          {
            t: 'list',
            items: [
              '開啟後，比分改用官網逐局資料計算，今天還沒登錄的成績也會先算進來；關閉時用後台登錄的成績計算。',
              `頁面會依比賽階段自動重新抓資料：賽前每 ${G.boxPollPre} 分鐘、比賽中每 ${G.boxPollLive} 分鐘、賽後每 ${G.boxPollPost} 分鐘、比賽暫停時每 ${G.boxPollStalled} 分鐘。畫面上會顯示「更新方式」與「上次更新」時間，請不要自己重新整理網頁。`,
              '只有「今天落在這一週」才能使用即時數據；即時同步被關閉時，會顯示「即時同步關閉中」，這時只能看登錄的成績。',
            ],
          },
        ],
      },
      {
        id: 'next',
        heading: '接下來',
        blocks: [
          { t: 'links', items: [{ href: '/guide/standings', label: '下一章：排名與同分判定' }, { href: '/guide/roster', label: '回「排陣容」' }] },
        ],
      },
    ],
  },

  // ══════════════════════════════════════════════════════════════════
  // 10. 排名與同分判定
  //    依據：src/components/overview/StandingsSection.js、src/lib/shared/tieBreakSteps.js（說明視窗與教學共用）、
  //    tieNoteText.js、standingsTiebreak.js、src/app/league/[leagueId]/page.js（勝差）、
  //    supabase/migrations/20270117_standings_tiebreak.sql（mv_league_standings 的排名）
  // ══════════════════════════════════════════════════════════════════
  {
    slug: 'standings',
    title: '排名與同分判定',
    summary: '戰績排行怎麼看、勝率與勝差怎麼算、同分時誰排前面，以及「同分說明」。',
    sections: [
      {
        id: 'table',
        heading: '戰績排行怎麼看',
        blocks: [
          {
            t: 'p',
            text: '聯盟總覽的「戰績排行」依勝率排名，每一欄的意思：',
          },
          {
            t: 'table',
            head: ['欄位', '意思'],
            rows: [
              ['戰績', '勝-敗-和（W-L-T）。類別制是累計「項目」的勝敗和，單勝制與積分制是累計每一週對戰的勝敗和（見上一章）'],
              ['勝率', '（勝 ＋ 0.5 × 和）÷（勝 ＋ 敗 ＋ 和）；還沒有任何結果時是 0'],
              ['連勝 / 連敗', '最近連續贏或輸了幾場'],
              ['勝差', '和第一名差幾場：（第一名的勝 − 我的勝 ＋ 我的敗 − 第一名的敗）÷ 2；第一名顯示「—」'],
              ['本週 Add 次數', '這個異動週已經用掉的 Add 次數／聯盟上限（不限制時顯示 ∞）'],
              ['Waiver 順位', '目前的 Waiver 順位，數字小的先處理（見 Waiver 與自由球員那一章）'],
            ],
          },
          {
            t: 'list',
            items: [
              '右上角的「即時」按鈕：開啟時，戰績用目前進行中的對戰比分計算；關閉時是「正式戰績」，只計入已結束的週次。',
              '隊名旁的綠色「x」表示這隊已經確定晉級季後賽（「已確定晉級季後賽」）；只看正式戰績，即時戰績不顯示。',
              '手機版每一列精簡顯示，點一下展開勝率、勝差、本週 Add 與 Waiver 順位。',
            ],
          },
        ],
      },
      {
        id: 'tiebreak',
        heading: '同分時誰排前面',
        blocks: [
          {
            t: 'p',
            text: '勝率相同（也就是淨勝（勝 − 敗）相同）的兩隊以上，依序用下面的方式決定名次。戰績排行右上角的「同分規則」按鈕也能隨時查看，內容與這裡是同一份：',
          },
          {
            t: 'steps',
            items: [
              ...tieBreakSteps('Head-to-Head').map((s) => s.text + (s.note || '')),
            ],
          },
          {
            t: 'note',
            tone: 'info',
            text: `${TIE_RECURSION.lead}${TIE_RECURSION.rest}${TIE_RECURSION.example}`,
          },
          {
            t: 'p',
            text: '三種計分方式的差別只是用詞：類別制比的是「類別」的勝敗；單勝制、積分制比的是「整場對戰」的勝敗；上一週的淨分在積分制是 fantasy 積分的差。單勝制與積分制的第 1 點是：',
          },
          {
            t: 'list',
            items: [tieBreakSteps('Head-to-Head One Win')[0].text, tieBreakSteps('Head-to-Head Fantasy Points')[1].text],
          },
        ],
      },
      {
        id: 'note',
        heading: '「同分說明」：為什麼這隊排在前面',
        blocks: [
          {
            t: 'list',
            items: [
              '同分的隊伍，隊名旁邊會有一個黃色的「!」。點開就會看到「誰前誰後、為什麼」：用了第幾點、雙方各自的數字（例如例行賽對戰勝率 66.7% vs 33.3%，或上一週淨分 +12 vs −5）。',
              '三隊以上同分時，說明會註明只計同分的那幾隊彼此之間的對戰。',
            ],
          },
          { t: 'note', tone: 'tip', text: '同分時第一個比的是同分隊伍彼此之間的對戰成績，所以和直接競爭者的對戰特別重要；第二個比的是上一週的淨分（得分差）。' },
          { t: 'note', tone: 'info', text: '季後賽有自己的平手規則（依聯盟設定比例行賽對戰成績或種子高低），不適用上面的三點，詳見季後賽章節。' },
          { t: 'links', items: [{ href: '/guide/playoffs#tiebreak', label: '季後賽平手怎麼判' }] },
        ],
      },
    ],
  },
]

export const GUIDE_UPCOMING_AFTER_P2 = [
  '季後賽',
  '歷史賽季與紀錄',
  '通知',
  '常見問題 FAQ',
  '聯盟經理專區',
]
