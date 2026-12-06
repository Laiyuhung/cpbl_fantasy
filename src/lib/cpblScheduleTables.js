// 中職賽程只有一張跨賽季的資料表 cpbl_schedule（用 season 欄位區分，season 由 date 自動算出）。
// 2026 賽程已經從舊表 cpbl_schedule_2026 併進來（舊表留作 cpbl_schedule_2026_archive 封存，程式不再讀）。
export const CURRENT_TABLE = 'cpbl_schedule'

// 這幾個賽季的「週次」還在舊的 schedule_date / add_date（跟賽程表無關），後台週次管理不能改它們。
export const LEGACY_YEARS = [2026]

// 以下三個保留是為了不用改每一個呼叫端：不論哪一年都是同一張表。
export const tableForYear = () => CURRENT_TABLE
export const tableForDate = () => CURRENT_TABLE
export const tablesForRange = () => [CURRENT_TABLE]

// 模擬賽程（sim_season_generate.sql 產生，備註 SIM_SEASON、編號 9001 起）不算真正的賽季賽程
export const SIM_REMARK = 'SIM_SEASON'

export const CPBL_TEAMS = ['統一獅', '中信兄弟', '樂天桃猿', '富邦悍將', '味全龍', '台鋼雄鷹']
export const STAGES = ['regular_season', 'spring_training']

/** 官網 box 頁的賽事代碼：A＝一軍、G＝熱身賽（春訓）、D＝二軍（stage=spring_training→G、major_game=false→D、其餘→A）。 */
export const kindCodeOf = (g) => (g.stage === 'spring_training' ? 'G' : g.major_game === false ? 'D' : 'A')
