// 計分方式（Scoring Type）的顯示名稱與說明。資料庫存的永遠是英文鍵，這裡只負責畫面上的文字。
// 全站所有出現計分方式的地方都從這裡取名稱，說明視窗（ScoringTypeInfo）也用這份內容。

export const SCORING_TYPES = ['Head-to-Head', 'Head-to-Head One Win', 'Head-to-Head Fantasy Points']

export const SCORING_TYPE_INFO = {
  'Head-to-Head': {
    short: '類別制',
    full: '類別制（Head-to-Head）',
    tagline: '每個數據項目各比一次，贏的項目越多越好',
    howScore: '本週每一個計分項目，兩隊各比一次：贏的項目 +1，輸的項目對方 +1，數字一樣算平手。全部比完，雙方「贏下的項目數」就是本週比分。',
    howWin: '本週贏下的項目比對手多的一方獲勝，項目數一樣就是和局。',
    howRecord: '戰績把「每個項目」的勝、敗、和一個一個累加起來。例如 47-0-181 是 47 個項目勝、0 個項目敗、181 個項目平手，不是 47 週。賽季剛開始、大家數據都是 0 時，項目全部平手，所以「和」會很多。',
    example: '設定 10 個項目，本週你贏 6 項、輸 3 項、平 1 項 → 本週比分 6:3，你獲勝；戰績累加 6 勝 3 敗 1 和。',
  },
  'Head-to-Head One Win': {
    short: '單勝制',
    full: '單勝制（Head-to-Head One Win）',
    tagline: '比法和類別制一樣，但一整週只算一勝或一敗',
    howScore: '跟類別制一樣：每個計分項目各比一次，贏下的項目數就是本週比分。',
    howWin: '贏下的項目比對手多的一方獲勝，項目數一樣就是和局。',
    howRecord: '戰績以「每週」計算：贏的那週記 1 勝，輸的記 1 敗，和局記 1 和。不論項目差多少，一週都只算一場。',
    example: '設定 10 個項目，本週你贏 6 項、輸 3 項、平 1 項 → 比分 6:3，你這週記 1 勝（對手記 1 敗）。',
  },
  'Head-to-Head Fantasy Points': {
    short: '積分制',
    full: '積分制（Head-to-Head Fantasy Points）',
    tagline: '每個項目乘上權重換算成積分，積分高的贏',
    howScore: '本週每一位球員的每個計分項目數據，乘上該項目的權重（可設 -10 到 10，負數代表扣分），全部加總就是本週積分。',
    howWin: '本週積分比對手高的一方獲勝，積分一樣就是和局。',
    howRecord: '戰績以「每週」計算：贏的那週記 1 勝，輸的記 1 敗，和局記 1 和。',
    example: '安打權重 1、全壘打權重 4、被三振權重 -0.5：一位球員 2 安打（含 1 轟）、1 次被三振 → 2×1 + 1×4 + 1×(-0.5) = 5.5 分。',
  },
}

// 三種計分方式共同的規則
export const SCORING_COMMON_RULES = [
  '越低越好的項目（例如投手的 ERA、WHIP、被安打，以及打者的被三振）：數字比較小的一方算贏。',
  '週投球局數沒達聯盟設定的下限時：類別制與單勝制，所有投球項目都判給對手（兩隊都沒達標則都算平手）；積分制則是這隊的投球積分算 0，打擊積分照算。',
  '本週還沒結束時，比分會即時更新，但勝負要等這週結束才會確定。',
  '戰績同分時，依序比較雙方對戰結果、上一週的淨分，最後以隨機抽籤決定。',
]

export const scoringTypeShort = (type) => SCORING_TYPE_INFO[type]?.short || type || '—'
export const scoringTypeFull = (type) => SCORING_TYPE_INFO[type]?.full || type || '—'
