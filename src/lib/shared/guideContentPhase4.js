// 站內使用教學第 4 期（章節 16）：積分與等級（簡介）。
// 原則同 guideContent.js（見 issue #418、#484）：只寫「玩家會看到什麼、怎麼理解」，**不寫算法**（沒有公式、權重、預期勝率等），
// 也**不寫等級的分數段數字**（2027 賽季開打 6～8 週後會依實際分布調整）。
// 能引用共用資料的就引用（等級名稱取自 rating.js 的 TIERS）；少數事實數字放在 GUIDE_FACTS_P4，
// tests/guide-content-phase4.test.mjs 會對照程式常數與原始碼，數字被改掉測試就會失敗。
import { TIERS } from './rating.js'

// 只寫在教學裡、但必須和程式一致的事實
export const GUIDE_FACTS_P4 = {
  startRating: 500, // rating.js RATING_DEFAULTS.startRating（新帳號的起始分數）
  placementGames: 0, // rating.js RATING_DEFAULTS.placementGames（0＝沒有定位期，一開始就有等級）
  leaderboardMinGames: 1, // rating.js RATING_DEFAULTS.leaderboardMinGames（完成幾場已結算對戰後上全站排行榜）
  firstSeasonYear: 2027, // ratingReplay.js RATING_EPOCH_DATE = '2027-01-01'（從 2027 賽季起累計，2026 不回補）
  settleDelayDays: 1, // ratingReplay.js isSettleable：對戰結束日 < 台灣今天，也就是結束的隔天起才結算
  regressesEachSeason: true, // rating.js seasonRegression 存在，ratingReplay.js seasonBoundaries 每個新賽季邊界（每年 1 月 1 日）對所有玩家套用一次（教學只說「往起始分數靠攏一些」，不寫比例與日期）
}
const R = GUIDE_FACTS_P4

// 等級名稱（由低到高）取自 rating.js 的 TIERS，不手抄第二份
const TIER_NAMES = TIERS.map((t) => t.name)

export const GUIDE_CHAPTERS_P4 = [
  // ═════════════════════════════════════════════════════════════════
  // 16. 積分與等級（簡介）
  //    依據：src/lib/shared/rating.js（起始分數 RATING_DEFAULTS.startRating、placementGames／leaderboardMinGames、TIERS 等級名稱）、
  //    ratingReplay.js（RATING_EPOCH_DATE 起算、isSettleable 結束隔天起結算、測試聯盟不計）、
  //    src/components/overview/RatingPanel.js（總覽頁「玩家積分排行」區塊與空狀態說明）、
  //    src/components/rating/TierBadge.js、src/lib/shared/ratingTiers.js（等級徽章）
  //    src/app/rating/page.js、components/rating/{MyRatingPanel,Leaderboard}.js（積分排行頁、我的積分紀錄、不在排行榜顯示我）、
  //    src/lib/shared/ratingNotify.js（結算通知）
  //    ※ 不寫算法與分數段。
  // ═════════════════════════════════════════════════════════════════
  {
    slug: 'rating',
    title: '積分與等級',
    summary: '每位玩家都有一個跨聯盟的積分與等級：一開始就有的起始分與等級、從哪裡看、什麼時候會更新。',
    sections: [
      {
        id: 'what',
        heading: '積分是什麼',
        blocks: [
          {
            t: 'p',
            text: `積分是每位玩家一個、跨聯盟共用的分數，用來呈現你在對戰中的長期表現。新帳號從 ${R.startRating} 分開始，每週對戰結算後，會依你的表現上升或下降。`,
          },
          {
            t: 'list',
            items: [
              `從 ${R.firstSeasonYear} 賽季起開始累計，之前的賽季不會回補，所以大家都是從 ${R.startRating} 分起跑。`,
              '你同時加入好幾個聯盟時，每個聯盟的對戰表現都會累計到同一個積分。',
              '每個新賽季開始時，所有人的積分都會往起始分數靠攏一些，所以新賽季的差距會比上賽季小一點；這是正常的調整，不代表你被扣分。',
              '通常贏球會加分、輸球會扣分；每一場實際加減多少，會依對戰的結果與對手而不同。',
              '積分和聯盟裡的「戰績排行」（勝敗、勝率、排名）是兩回事：戰績排行只看這個聯盟這個賽季，積分則是跨聯盟、長期累計。',
            ],
          },
          {
            t: 'note',
            tone: 'info',
            text: '積分是用來看自己的表現與和其他玩家比較，不影響聯盟裡的戰績排名、季後賽資格或任何功能的使用。',
          },
        ],
      },
      {
        id: 'tiers',
        heading: '等級',
        blocks: [
          {
            t: 'p',
            text: `積分會對應到一個等級，從低到高依序是：${TIER_NAMES.join('、')}。每個等級都有自己的名稱、顏色與圖示，不只靠顏色分辨。每個等級對應的分數範圍會依賽季的實際分布調整，所以這裡不列數字。`,
          },
          {
            t: 'p',
            text: `每個人一開始就有積分與等級：新帳號的 ${R.startRating} 分也有對應的等級，第一場對戰結算之前就看得到，不用先打滿幾場才會出現。`,
          },
        ],
      },
      {
        id: 'where',
        heading: '在哪裡看',
        blocks: [
          {
            t: 'p',
            text: '目前可以在聯盟總覽頁的「玩家積分排行」區塊看到：這個聯盟每位玩家的名次、等級、積分（寬版面的欄位標題叫「戰績分」，就是你的積分）、已完成的場數，以及「最近變動」（上一次結算增加或減少了多少）。你自己那一列會特別標示。',
          },
          {
            t: 'note',
            tone: 'tip',
            text: `聯盟只要有成員，就會列出所有人的積分與等級：還沒完成任何對戰結算的玩家顯示 ${R.startRating} 分、0 場，「最近變動」是「—」；已經有積分紀錄的玩家（積分跨聯盟共用，例如在其他聯盟打過）則顯示目前的積分。等第一批對戰結算後，分數、場數與最近變動才會開始變化。只有聯盟還沒有成員，或是測試用的聯盟，才會只看到說明文字。`,
          },
          { t: 'p', text: '各等級的分數範圍可以在總覽頁積分排行下方的「等級說明」查看（點開就會展開）。' },
          {
            t: 'p',
            text: `想看全站玩家的排名，點左側選單的「積分排行」（網址 /rating）：頁面最上面是「我的積分紀錄」，下面是全站排行榜。排行榜列出至少完成 ${R.leaderboardMinGames} 場已結算對戰的玩家，可以依等級篩選。還沒上榜時，「我的名次」會顯示「尚未上榜」，但你的積分與等級照常顯示。排行榜有一個「不在排行榜顯示我」的開關，打開後其他人看不到你，你自己仍看得到自己的名次。`,
          },
          {
            t: 'p',
            text: '「我的積分紀錄」會畫出你的積分走勢，並列出最近幾天每一次結算的變動、場數與對應的聯盟，方便對照是哪一場對戰讓分數變化。還沒有任何結算時，只會顯示說明文字（你目前的積分與等級仍可以在下方的「我的名次」看到）。',
          },
          {
            t: 'p',
            text: '每天積分結算完成後，如果你有新的結算，會收到一則站內通知（標題以「積分結算」開頭，會寫出這次增減的分數與目前積分），點進去會到積分排行頁；一次補算好幾天時只會通知最新一天。',
          },
        ],
      },
      {
        id: 'timing',
        heading: '什麼時候更新',
        blocks: [
          {
            t: 'list',
            items: [
              `積分在每週對戰結束後的隔天結算（對戰結束日之後的第 ${R.settleDelayDays} 天起），不是比賽一打完就立刻變動。`,
              '對戰分數在結束後的一段時間內，還可能因為成績更正而調整；積分會跟著重新計算，所以你看到的數字偶爾會有小幅修正。',
              '測試用的聯盟不計入積分。',
            ],
          },
        ],
      },
      {
        id: 'faq',
        heading: '常見問題',
        blocks: [
          {
            t: 'list',
            items: [
              `為什麼我還沒有名次？你的積分與等級從一開始就有，只是全站排行榜要完成 ${R.leaderboardMinGames} 場已結算的對戰才會列出你，之前「我的名次」會顯示「尚未上榜」。`,
              '為什麼我的積分沒有馬上變？因為積分是對戰結束的隔天才結算。',
              '為什麼我贏了積分卻只加一點？每一場加減多少會依對戰的結果與對手而不同，不是固定的數字。',
              '輸了一定會被扣分嗎？多數情況會，但在類別制聯盟裡，如果雙方實力差距很大、對戰結果又很接近，也可能反過來（例如強的一方險勝卻沒加分、弱的一方小輸卻沒扣分）。這是正常的，不是系統出錯。',
              '我加入了多個聯盟，積分會分開算嗎？不會，所有聯盟共用同一個積分。',
            ],
          },
          { t: 'links', items: [{ href: '/guide/standings', label: '排名與同分判定' }, { href: '/guide/glossary', label: '名詞表' }, { href: '/guide', label: '回教學目錄' }] },
        ],
      },
    ],
  },
]
