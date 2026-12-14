// 打者／投手的數據項目（建立聯盟、編輯聯盟、伺服器端驗證共用同一份），以及「最多選幾項」的規則。
//   項目名稱是英文全名加縮寫（資料庫存的也是這個）；畫面上的中文名稱見 src/lib/shared/statNames.js。
export const MAX_STAT_CATEGORIES = 30 // 打者＋投手合計最多 30 項

export const BATTER_STAT_CATEGORIES = [
  'Games Played (GP)',
  'Plate Appearances (PA)',
  'At Bats (AB)',
  'Hits (H)',
  'Singles (1B)',
  'Doubles (2B)',
  'Triples (3B)',
  'Home Runs (HR)',
  'Extra Base Hits (XBH)',
  'Total Bases (TB)',
  'Runs (R)',
  'Runs Batted In (RBI)',
  'Strikeouts (K)',
  'Walks (BB)',
  'Hit By Pitch (HBP)',
  'Sacrifice Hits (SH)',
  'Sacrifice Flies (SF)',
  'Stolen Bases (SB)',
  'Caught Stealing (CS)',
  'Ground Into Double Play (GIDP)',
  'Hitting for the Cycle (CYC)',
  'Batting Average (AVG)',
  'On-base Percentage (OBP)',
  'Slugging Percentage (SLG)',
  'On-base + Slugging Percentage (OPS)'
]

export const PITCHER_STAT_CATEGORIES = [
  'Appearances (APP)',
  'Games Started (GS)',
  'Relief Appearances (RAPP)',
  'Innings Pitched (IP)',
  'Outs (OUT)',
  'Total Batters Faced (TBF)',
  'Pitch Count (PC)',
  'Wins (W)',
  'Losses (L)',
  'Holds (HLD)',
  'Saves (SV)',
  'Saves + Holds (SV+HLD)',
  'Relief Wins (RW)',
  'Relief Losses (RL)',
  'Hits (H)',
  'Home Runs (HR)',
  'Strikeouts (K)',
  'Walks (BB)',
  'Intentional Walks (IBB)',
  'Hit Batters (HBP)',
  'Runs Allowed (RA)',
  'Earned Runs (ER)',
  'Quality Starts (QS)',
  'Complete Games (CG)',
  'Shutouts (SHO)',
  'Perfect Games (PG)',
  'No Hitters (NH)',
  'Earned Run Average (ERA)',
  '(Walks + Hits)/ Innings Pitched (WHIP)',
  'Winning Percentage (WIN%)',
  'Strikeouts per Nine Innings (K/9)',
  'Walks Per Nine Innings (BB/9)',
  'Strikeout to Walk Ratio (K/BB)',
  'Hits Per Nine Innings (H/9)',
  'On-base Percentage Against (OBPA)'
]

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
