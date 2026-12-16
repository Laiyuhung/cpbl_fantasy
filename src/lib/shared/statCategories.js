// 打者／投手的數據項目（建立聯盟、編輯聯盟、伺服器端驗證共用同一份），以及「最多選幾項」的規則。
//   項目名稱是英文全名加縮寫（資料庫存的也是這個）；畫面上的中文名稱見 src/lib/shared/statNames.js。
//   每個項目的屬性只寫在 BATTER_STATS／PITCHER_STATS 這一處：
//     label          名稱（league_settings 存的值）
//     abbr           縮寫（大寫；畫面與各處數據列的 key 用它的小寫）
//     side           'batter'｜'pitcher'
//     lowerIsBetter  越低越好（ERA、被安打…）：比分、排名、差異顏色都看它
//     decimals       顯示的小數位數：3＝打擊率類（.333）、2＝ERA／WHIP／每九局類、1＝投球局數（9.1 的局.出局寫法）、0＝計次
//     column         對戰統計（manager_stats／v_weekly_manager_stats）的欄位名稱（b_xxx／p_xxx）
//   BATTER_STAT_CATEGORIES／PITCHER_STAT_CATEGORIES 是由它們衍生的名稱陣列（維持舊的匯出）。
//   新增項目只要在這裡加一筆；中文名稱另外加到 statNames.js。
export const MAX_STAT_CATEGORIES = 30 // 打者＋投手合計最多 30 項

export const BATTER_STATS = [
  { label: 'Games Played (GP)', abbr: 'GP', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_gp' },
  { label: 'Plate Appearances (PA)', abbr: 'PA', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_pa' },
  { label: 'At Bats (AB)', abbr: 'AB', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_ab' },
  { label: 'Hits (H)', abbr: 'H', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_h' },
  { label: 'Singles (1B)', abbr: '1B', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_1b' },
  { label: 'Doubles (2B)', abbr: '2B', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_2b' },
  { label: 'Triples (3B)', abbr: '3B', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_3b' },
  { label: 'Home Runs (HR)', abbr: 'HR', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_hr' },
  { label: 'Extra Base Hits (XBH)', abbr: 'XBH', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_xbh' },
  { label: 'Total Bases (TB)', abbr: 'TB', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_tb' },
  { label: 'Runs (R)', abbr: 'R', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_r' },
  { label: 'Runs Batted In (RBI)', abbr: 'RBI', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_rbi' },
  { label: 'Strikeouts (K)', abbr: 'K', side: 'batter', lowerIsBetter: true, decimals: 0, column: 'b_k' },
  { label: 'Walks (BB)', abbr: 'BB', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_bb' },
  { label: 'Hit By Pitch (HBP)', abbr: 'HBP', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_hbp' },
  { label: 'Sacrifice Hits (SH)', abbr: 'SH', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_sh' },
  { label: 'Sacrifice Flies (SF)', abbr: 'SF', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_sf' },
  { label: 'Stolen Bases (SB)', abbr: 'SB', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_sb' },
  { label: 'Caught Stealing (CS)', abbr: 'CS', side: 'batter', lowerIsBetter: true, decimals: 0, column: 'b_cs' },
  { label: 'Ground Into Double Play (GIDP)', abbr: 'GIDP', side: 'batter', lowerIsBetter: true, decimals: 0, column: 'b_gidp' },
  { label: 'Hitting for the Cycle (CYC)', abbr: 'CYC', side: 'batter', lowerIsBetter: false, decimals: 0, column: 'b_cyc' },
  { label: 'Batting Average (AVG)', abbr: 'AVG', side: 'batter', lowerIsBetter: false, decimals: 3, column: 'b_avg' },
  { label: 'On-base Percentage (OBP)', abbr: 'OBP', side: 'batter', lowerIsBetter: false, decimals: 3, column: 'b_obp' },
  { label: 'Slugging Percentage (SLG)', abbr: 'SLG', side: 'batter', lowerIsBetter: false, decimals: 3, column: 'b_slg' },
  { label: 'On-base + Slugging Percentage (OPS)', abbr: 'OPS', side: 'batter', lowerIsBetter: false, decimals: 3, column: 'b_ops' },
]
export const BATTER_STAT_CATEGORIES = BATTER_STATS.map((c) => c.label)

export const PITCHER_STATS = [
  { label: 'Appearances (APP)', abbr: 'APP', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_app' },
  { label: 'Games Started (GS)', abbr: 'GS', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_gs' },
  { label: 'Relief Appearances (RAPP)', abbr: 'RAPP', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_rapp' },
  { label: 'Innings Pitched (IP)', abbr: 'IP', side: 'pitcher', lowerIsBetter: false, decimals: 1, column: 'p_ip' },
  { label: 'Outs (OUT)', abbr: 'OUT', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_outs' },
  { label: 'Total Batters Faced (TBF)', abbr: 'TBF', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_tbf' },
  { label: 'Pitch Count (PC)', abbr: 'PC', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_pc' },
  { label: 'Wins (W)', abbr: 'W', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_w' },
  { label: 'Losses (L)', abbr: 'L', side: 'pitcher', lowerIsBetter: true, decimals: 0, column: 'p_l' },
  { label: 'Holds (HLD)', abbr: 'HLD', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_hld' },
  { label: 'Saves (SV)', abbr: 'SV', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_sv' },
  { label: 'Saves + Holds (SV+HLD)', abbr: 'SV+HLD', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_svhld' },
  { label: 'Relief Wins (RW)', abbr: 'RW', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_rw' },
  { label: 'Relief Losses (RL)', abbr: 'RL', side: 'pitcher', lowerIsBetter: true, decimals: 0, column: 'p_rl' },
  { label: 'Hits (H)', abbr: 'H', side: 'pitcher', lowerIsBetter: true, decimals: 0, column: 'p_h' },
  { label: 'Home Runs (HR)', abbr: 'HR', side: 'pitcher', lowerIsBetter: true, decimals: 0, column: 'p_hr' },
  { label: 'Strikeouts (K)', abbr: 'K', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_k' },
  { label: 'Walks (BB)', abbr: 'BB', side: 'pitcher', lowerIsBetter: true, decimals: 0, column: 'p_bb' },
  { label: 'Intentional Walks (IBB)', abbr: 'IBB', side: 'pitcher', lowerIsBetter: true, decimals: 0, column: 'p_ibb' },
  { label: 'Hit Batters (HBP)', abbr: 'HBP', side: 'pitcher', lowerIsBetter: true, decimals: 0, column: 'p_hbp' },
  { label: 'Runs Allowed (RA)', abbr: 'RA', side: 'pitcher', lowerIsBetter: true, decimals: 0, column: 'p_ra' },
  { label: 'Earned Runs (ER)', abbr: 'ER', side: 'pitcher', lowerIsBetter: true, decimals: 0, column: 'p_er' },
  { label: 'Quality Starts (QS)', abbr: 'QS', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_qs' },
  { label: 'Complete Games (CG)', abbr: 'CG', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_cg' },
  { label: 'Shutouts (SHO)', abbr: 'SHO', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_sho' },
  { label: 'Perfect Games (PG)', abbr: 'PG', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_pg' },
  { label: 'No Hitters (NH)', abbr: 'NH', side: 'pitcher', lowerIsBetter: false, decimals: 0, column: 'p_nh' },
  { label: 'Earned Run Average (ERA)', abbr: 'ERA', side: 'pitcher', lowerIsBetter: true, decimals: 2, column: 'p_era' },
  { label: '(Walks + Hits)/ Innings Pitched (WHIP)', abbr: 'WHIP', side: 'pitcher', lowerIsBetter: true, decimals: 2, column: 'p_whip' },
  { label: 'Winning Percentage (WIN%)', abbr: 'WIN%', side: 'pitcher', lowerIsBetter: false, decimals: 3, column: 'p_win%' },
  { label: 'Strikeouts per Nine Innings (K/9)', abbr: 'K/9', side: 'pitcher', lowerIsBetter: false, decimals: 2, column: 'p_k/9' },
  { label: 'Walks Per Nine Innings (BB/9)', abbr: 'BB/9', side: 'pitcher', lowerIsBetter: true, decimals: 2, column: 'p_bb/9' },
  { label: 'Strikeout to Walk Ratio (K/BB)', abbr: 'K/BB', side: 'pitcher', lowerIsBetter: false, decimals: 2, column: 'p_k/bb' },
  { label: 'Hits Per Nine Innings (H/9)', abbr: 'H/9', side: 'pitcher', lowerIsBetter: true, decimals: 2, column: 'p_h/9' },
  { label: 'On-base Percentage Against (OBPA)', abbr: 'OBPA', side: 'pitcher', lowerIsBetter: true, decimals: 3, column: 'p_obpa' },
]
export const PITCHER_STAT_CATEGORIES = PITCHER_STATS.map((c) => c.label)

/** 越低越好的項目縮寫集合（預設小寫，例如 'era'；upper:true 回大寫）。side：'batter'｜'pitcher' */
export function lowerIsBetterAbbrs(side, { upper = false } = {}) {
  const list = side === 'batter' ? BATTER_STATS : PITCHER_STATS
  return new Set(list.filter((c) => c.lowerIsBetter).map((c) => (upper ? c.abbr : c.abbr.toLowerCase())))
}

const LOWER_ABBRS = { batter: lowerIsBetterAbbrs('batter'), pitcher: lowerIsBetterAbbrs('pitcher') }

/** 某個項目是不是越低越好（abbr 大小寫都可以） */
export function isLowerIsBetter(side, abbr) {
  return (side === 'batter' ? LOWER_ABBRS.batter : LOWER_ABBRS.pitcher).has(String(abbr ?? '').toLowerCase())
}

export const ALL_STATS = [...BATTER_STATS, ...PITCHER_STATS]

const statsOf = (side) => (side === 'batter' ? BATTER_STATS : side === 'pitcher' ? PITCHER_STATS : ALL_STATS)
const abbrKey = (v) => String(v ?? '').trim().toUpperCase()

/**
 * 找一個項目的 metadata：key 可以是名稱（'Earned Run Average (ERA)'）、縮寫（大小寫都可以）或對戰統計欄位（'p_era'）。
 * side 不給時打者優先（縮寫在打者、投手都有的項目，例如 H、HR、K，只有 lowerIsBetter／column 不同）。找不到回 null。
 */
export function findStat(key, side = null) {
  const list = statsOf(side)
  const raw = String(key ?? '').trim()
  if (!raw) return null
  const upper = abbrKey(raw)
  return list.find((c) => c.label === raw) || list.find((c) => c.abbr === upper) || list.find((c) => c.column === raw.toLowerCase()) || null
}

/**
 * 顯示的小數位數（見上面的 decimals）。FP（Fantasy Points 總分）不是數據項目，固定 2 位；
 * 不認識的項目回 0。小數位數在打者、投手相同，所以不用分 side。
 */
export function statDecimals(key) {
  if (abbrKey(key) === 'FP') return 2
  return findStat(key)?.decimals ?? 0
}

/** 小數位數是 n 的縮寫（大寫），例如 abbrsWithDecimals(3) → ['AVG', 'OBP', …] */
export function abbrsWithDecimals(n) {
  return [...new Set(ALL_STATS.filter((c) => c.decimals === n).map((c) => c.abbr))]
}

/** 小數位數是 n 的對戰統計欄位，例如 columnsWithDecimals(2) → ['p_era', 'p_whip', …] */
export function columnsWithDecimals(n) {
  return ALL_STATS.filter((c) => c.decimals === n).map((c) => c.column)
}

// 不是數據項目、但對戰統計表裡也有、越低越好的欄位：b_e（失誤）、b_so（三振的舊欄位名稱）
const EXTRA_LOWER_COLUMNS = ['b_e', 'b_so']

/** 越低越好的對戰統計欄位（'p_era'、'b_k'…） */
export const LOWER_IS_BETTER_COLUMNS = new Set([...ALL_STATS.filter((c) => c.lowerIsBetter).map((c) => c.column), ...EXTRA_LOWER_COLUMNS])

/** 對戰統計欄位是不是越低越好（大小寫都可以） */
export function isLowerIsBetterColumn(column) {
  return LOWER_IS_BETTER_COLUMNS.has(String(column ?? '').toLowerCase())
}

/** 項目名稱 → 對戰統計欄位；不認識的名稱回 null */
export function statColumn(side, label) {
  return findStat(label, side)?.column ?? null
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
