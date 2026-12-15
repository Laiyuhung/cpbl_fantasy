// 打者／投手的數據項目（建立聯盟、編輯聯盟、伺服器端驗證共用同一份），以及「最多選幾項」的規則。
//   項目名稱是英文全名加縮寫（資料庫存的也是這個）；畫面上的中文名稱見 src/lib/shared/statNames.js。
//   每個項目的屬性（縮寫、打者／投手、越低越好）只寫在 BATTER_STATS／PITCHER_STATS 這一處；
//   BATTER_STAT_CATEGORIES／PITCHER_STAT_CATEGORIES 是由它們衍生的名稱陣列（資料庫存的值）。
//   新增項目請加在這裡；顯示的小數位數與中文名稱見 statDisplayFormat.js／statNames.js。
export const MAX_STAT_CATEGORIES = 30 // 打者＋投手合計最多 30 項

export const BATTER_STATS = [
  { label: 'Games Played (GP)', abbr: 'GP', side: 'batter', lowerIsBetter: false },
  { label: 'Plate Appearances (PA)', abbr: 'PA', side: 'batter', lowerIsBetter: false },
  { label: 'At Bats (AB)', abbr: 'AB', side: 'batter', lowerIsBetter: false },
  { label: 'Hits (H)', abbr: 'H', side: 'batter', lowerIsBetter: false },
  { label: 'Singles (1B)', abbr: '1B', side: 'batter', lowerIsBetter: false },
  { label: 'Doubles (2B)', abbr: '2B', side: 'batter', lowerIsBetter: false },
  { label: 'Triples (3B)', abbr: '3B', side: 'batter', lowerIsBetter: false },
  { label: 'Home Runs (HR)', abbr: 'HR', side: 'batter', lowerIsBetter: false },
  { label: 'Extra Base Hits (XBH)', abbr: 'XBH', side: 'batter', lowerIsBetter: false },
  { label: 'Total Bases (TB)', abbr: 'TB', side: 'batter', lowerIsBetter: false },
  { label: 'Runs (R)', abbr: 'R', side: 'batter', lowerIsBetter: false },
  { label: 'Runs Batted In (RBI)', abbr: 'RBI', side: 'batter', lowerIsBetter: false },
  { label: 'Strikeouts (K)', abbr: 'K', side: 'batter', lowerIsBetter: true },
  { label: 'Walks (BB)', abbr: 'BB', side: 'batter', lowerIsBetter: false },
  { label: 'Hit By Pitch (HBP)', abbr: 'HBP', side: 'batter', lowerIsBetter: false },
  { label: 'Sacrifice Hits (SH)', abbr: 'SH', side: 'batter', lowerIsBetter: false },
  { label: 'Sacrifice Flies (SF)', abbr: 'SF', side: 'batter', lowerIsBetter: false },
  { label: 'Stolen Bases (SB)', abbr: 'SB', side: 'batter', lowerIsBetter: false },
  { label: 'Caught Stealing (CS)', abbr: 'CS', side: 'batter', lowerIsBetter: true },
  { label: 'Ground Into Double Play (GIDP)', abbr: 'GIDP', side: 'batter', lowerIsBetter: true },
  { label: 'Hitting for the Cycle (CYC)', abbr: 'CYC', side: 'batter', lowerIsBetter: false },
  { label: 'Batting Average (AVG)', abbr: 'AVG', side: 'batter', lowerIsBetter: false },
  { label: 'On-base Percentage (OBP)', abbr: 'OBP', side: 'batter', lowerIsBetter: false },
  { label: 'Slugging Percentage (SLG)', abbr: 'SLG', side: 'batter', lowerIsBetter: false },
  { label: 'On-base + Slugging Percentage (OPS)', abbr: 'OPS', side: 'batter', lowerIsBetter: false },
]
export const BATTER_STAT_CATEGORIES = BATTER_STATS.map((c) => c.label)

export const PITCHER_STATS = [
  { label: 'Appearances (APP)', abbr: 'APP', side: 'pitcher', lowerIsBetter: false },
  { label: 'Games Started (GS)', abbr: 'GS', side: 'pitcher', lowerIsBetter: false },
  { label: 'Relief Appearances (RAPP)', abbr: 'RAPP', side: 'pitcher', lowerIsBetter: false },
  { label: 'Innings Pitched (IP)', abbr: 'IP', side: 'pitcher', lowerIsBetter: false },
  { label: 'Outs (OUT)', abbr: 'OUT', side: 'pitcher', lowerIsBetter: false },
  { label: 'Total Batters Faced (TBF)', abbr: 'TBF', side: 'pitcher', lowerIsBetter: false },
  { label: 'Pitch Count (PC)', abbr: 'PC', side: 'pitcher', lowerIsBetter: false },
  { label: 'Wins (W)', abbr: 'W', side: 'pitcher', lowerIsBetter: false },
  { label: 'Losses (L)', abbr: 'L', side: 'pitcher', lowerIsBetter: true },
  { label: 'Holds (HLD)', abbr: 'HLD', side: 'pitcher', lowerIsBetter: false },
  { label: 'Saves (SV)', abbr: 'SV', side: 'pitcher', lowerIsBetter: false },
  { label: 'Saves + Holds (SV+HLD)', abbr: 'SV+HLD', side: 'pitcher', lowerIsBetter: false },
  { label: 'Relief Wins (RW)', abbr: 'RW', side: 'pitcher', lowerIsBetter: false },
  { label: 'Relief Losses (RL)', abbr: 'RL', side: 'pitcher', lowerIsBetter: true },
  { label: 'Hits (H)', abbr: 'H', side: 'pitcher', lowerIsBetter: true },
  { label: 'Home Runs (HR)', abbr: 'HR', side: 'pitcher', lowerIsBetter: true },
  { label: 'Strikeouts (K)', abbr: 'K', side: 'pitcher', lowerIsBetter: false },
  { label: 'Walks (BB)', abbr: 'BB', side: 'pitcher', lowerIsBetter: true },
  { label: 'Intentional Walks (IBB)', abbr: 'IBB', side: 'pitcher', lowerIsBetter: true },
  { label: 'Hit Batters (HBP)', abbr: 'HBP', side: 'pitcher', lowerIsBetter: true },
  { label: 'Runs Allowed (RA)', abbr: 'RA', side: 'pitcher', lowerIsBetter: true },
  { label: 'Earned Runs (ER)', abbr: 'ER', side: 'pitcher', lowerIsBetter: true },
  { label: 'Quality Starts (QS)', abbr: 'QS', side: 'pitcher', lowerIsBetter: false },
  { label: 'Complete Games (CG)', abbr: 'CG', side: 'pitcher', lowerIsBetter: false },
  { label: 'Shutouts (SHO)', abbr: 'SHO', side: 'pitcher', lowerIsBetter: false },
  { label: 'Perfect Games (PG)', abbr: 'PG', side: 'pitcher', lowerIsBetter: false },
  { label: 'No Hitters (NH)', abbr: 'NH', side: 'pitcher', lowerIsBetter: false },
  { label: 'Earned Run Average (ERA)', abbr: 'ERA', side: 'pitcher', lowerIsBetter: true },
  { label: '(Walks + Hits)/ Innings Pitched (WHIP)', abbr: 'WHIP', side: 'pitcher', lowerIsBetter: true },
  { label: 'Winning Percentage (WIN%)', abbr: 'WIN%', side: 'pitcher', lowerIsBetter: false },
  { label: 'Strikeouts per Nine Innings (K/9)', abbr: 'K/9', side: 'pitcher', lowerIsBetter: false },
  { label: 'Walks Per Nine Innings (BB/9)', abbr: 'BB/9', side: 'pitcher', lowerIsBetter: true },
  { label: 'Strikeout to Walk Ratio (K/BB)', abbr: 'K/BB', side: 'pitcher', lowerIsBetter: false },
  { label: 'Hits Per Nine Innings (H/9)', abbr: 'H/9', side: 'pitcher', lowerIsBetter: true },
  { label: 'On-base Percentage Against (OBPA)', abbr: 'OBPA', side: 'pitcher', lowerIsBetter: true },
]
export const PITCHER_STAT_CATEGORIES = PITCHER_STATS.map((c) => c.label)

/** 越低越好的項目縮寫集合（預設小寫，例如 'era'；upper:true 回大寫）。side：'batter'｜'pitcher' */
export function lowerIsBetterAbbrs(side, { upper = false } = {}) {
  const list = side === 'batter' ? BATTER_STATS : PITCHER_STATS
  return new Set(list.filter((c) => c.lowerIsBetter).map((c) => (upper ? c.abbr : c.abbr.toLowerCase())))
}

/** 某個項目是不是越低越好（abbr 大小寫都可以） */
export function isLowerIsBetter(side, abbr) {
  return lowerIsBetterAbbrs(side).has(String(abbr ?? '').toLowerCase())
}

const BATTER_SET = new Set(BATTER_STAT_CATEGORIES)
const PITCHER_SET = new Set(PITCHER_STAT_CATEGORIES)

/**
 * 檢查選的數據項目：打者、投手各至少 1 項；每一項都必須是合法的項目、不能重複；合計最多 MAX_STAT_CATEGORIES 項。
 * 回傳錯誤訊息（中文），沒問題回傳 ''。畫面上的勾選清單到上限就會停用其他項目，伺服器端再檢查一次（不能只靠畫面）。
 */
export function statCategoriesError(batter, pitcher) {
  if (!Array.isArray(batter) || !Array.isArray(pitcher)) return '請選擇打者與投手的數據項目'
  if (batter.length === 0) return '至少要選一項打者數據'
  if (pitcher.length === 0) return '至少要選一項投手數據'
  const unknown = [...batter.filter((x) => !BATTER_SET.has(x)), ...pitcher.filter((x) => !PITCHER_SET.has(x))]
  if (unknown.length > 0) return `有不認識的數據項目：${unknown.slice(0, 3).join('、')}${unknown.length > 3 ? ' 等' : ''}`
  if (new Set(batter).size !== batter.length || new Set(pitcher).size !== pitcher.length) return '數據項目有重複'
  const total = batter.length + pitcher.length
  if (total > MAX_STAT_CATEGORIES) return `數據項目最多選 ${MAX_STAT_CATEGORIES} 項（打者＋投手合計），目前選了 ${total} 項`
  return ''
}
