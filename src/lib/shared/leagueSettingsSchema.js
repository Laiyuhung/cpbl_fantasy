// 聯盟設定的「表單標籤 ↔ 資料庫欄位」對照，只在這裡寫一次。
//   表單（建立／編輯聯盟）用英文標籤當 key：settings[section][label]；資料庫是 league_settings 的欄位。
//   formToRow(settings)        表單 → 要寫進 league_settings 的欄位（建立與編輯共用）
//   rowToForm(row, base)       資料庫列 → 表單設定物件（續開預填用；欄位是空的就用 base 的預設值）
// 新增一個設定只要在 FIELDS 加一筆。
import { normalizeRosterPositions } from '@/lib/shared/rosterSlots'
import { taiwanDateTimeToUtc } from '@/lib/shared/taiwanDate'

/** 把 datetime-local 字串視為台灣時間（+08:00），存成 ISO（UTC）；格式不對回 null */
export function toTaiwanIso(dt) {
  if (!dt) return null
  const [datePart, timePart] = dt.split('T')
  if (!datePart || !timePart) return null
  const d = taiwanDateTimeToUtc(datePart, timePart)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** 前端送來的設定物件裡，這個選項的鍵（對應資料庫欄位 allow_injured_to_injury_slot） */
export const ALLOW_DIRECT_TO_NA_KEY = 'Allow non-major players from waivers or free agents to be added directly to the NA slot'

const pick = (v, fallback) => (v === null || v === undefined ? fallback : v)
const str = (v, fallback) => (v === null || v === undefined ? fallback : String(v))
const noLimit = (v, fallback) => (v === null ? 'No limit' : str(v, fallback))
const limitToDb = (v) => (v === 'No limit' ? null : parseInt(v))
const copyList = (v) => (Array.isArray(v) ? JSON.parse(JSON.stringify(v)) : [])

// toDb(settings)：從整份表單設定算出這個欄位要寫的值；fromDb(value, baseValue)：資料庫值 → 表單值（省略＝空值用預設）
const get = (section, label) => (s) => s[section][label]
const FIELDS = [
  { section: 'general', label: 'League Name', column: 'league_name', toDb: get('general', 'League Name') },
  { section: 'general', label: 'Draft Type', column: 'draft_type', toDb: get('general', 'Draft Type') },
  { section: 'general', label: 'Live Draft Pick Time', column: 'live_draft_pick_time', toDb: (s) => (s.general['Draft Type'] === 'Live Draft' ? s.general['Live Draft Pick Time'] : null) },
  { section: 'general', label: 'Live Draft Time', column: 'live_draft_time', toDb: (s) => (s.general['Draft Type'] === 'Live Draft' ? toTaiwanIso(s.general['Live Draft Time']) : null), fromDb: () => '' }, // 新賽季的選秀時間要重新選
  { section: 'general', label: 'Max Teams', column: 'max_teams', toDb: (s) => parseInt(s.general['Max Teams']), fromDb: str },
  { section: 'general', label: 'Scoring Type', column: 'scoring_type', toDb: get('general', 'Scoring Type') },

  { section: 'acquisitions', label: 'Trade Deadline', column: 'trade_end_date', toDb: get('acquisitions', 'Trade Deadline') },
  { section: 'acquisitions', label: 'Max Acquisitions per Week', column: 'max_acquisitions_per_week', toDb: get('acquisitions', 'Max Acquisitions per Week'), fromDb: str },

  { section: 'waivers', label: 'Waiver Players Time', column: 'waiver_players_unfreeze_time', toDb: get('waivers', 'Waiver Players Time') },
  { section: 'waivers', label: ALLOW_DIRECT_TO_NA_KEY, column: 'allow_injured_to_injury_slot', toDb: get('waivers', ALLOW_DIRECT_TO_NA_KEY) },
  { section: 'waivers', label: 'Post Draft Waiver Time', column: 'post_draft_players_unfreeze_time', toDb: get('waivers', 'Post Draft Waiver Time') },

  { section: 'trading', label: 'Trade Review', column: 'trade_review', toDb: get('trading', 'Trade Review') },
  { section: 'trading', label: 'Trade Reject Time', column: 'trade_reject_time', toDb: (s) => (s.trading['Trade Review'] === 'No review' ? null : s.trading['Trade Reject Time']) },
  { section: 'trading', label: 'Trade Reject percentage needed', column: 'trade_reject_percentage', toDb: (s) => (s.trading['Trade Review'] === 'No review' ? null : s.trading['Trade Reject percentage needed']) },

  { section: 'roster', label: 'Min Innings pitched per team per week', column: 'min_innings_pitched_per_week', toDb: get('roster', 'Min Innings pitched per team per week'), fromDb: str },
  { section: 'roster', label: 'Foreigner On Team Limit', column: 'foreigner_on_team_limit', toDb: (s) => limitToDb(s.roster['Foreigner On Team Limit']), fromDb: noLimit },
  { section: 'roster', label: 'Foreigner Active Limit', column: 'foreigner_active_limit', toDb: (s) => limitToDb(s.roster['Foreigner Active Limit']), fromDb: noLimit },
  { section: 'roster', label: 'Roster Positions', column: 'roster_positions', toDb: (s) => normalizeRosterPositions(s.roster['Roster Positions']) }, // 按預定義順序排列

  { section: 'scoring', label: 'Start Scoring On', column: 'start_scoring_on', toDb: get('scoring', 'Start Scoring On'), fromDb: (_v, base) => base }, // 新賽季的日期，由表單依可選日期決定
  { section: 'scoring', label: 'Batter Stat Categories', column: 'batter_stat_categories', toDb: (s) => copyList(s.scoring['Batter Stat Categories']) }, // 保持前端傳來的順序
  { section: 'scoring', label: 'Pitcher Stat Categories', column: 'pitcher_stat_categories', toDb: (s) => copyList(s.scoring['Pitcher Stat Categories']) },

  { section: 'playoffs', label: 'Playoffs', column: 'playoffs', toDb: get('playoffs', 'Playoffs') },
  { section: 'playoffs', label: 'Playoffs start', column: 'playoffs_start', toDb: (s) => (s.playoffs['Playoffs'] === 'No playoffs' ? null : s.playoffs['Playoffs start']), fromDb: (_v, base) => base },
  { section: 'playoffs', label: 'Playoff/ranking Tie-Breaker', column: 'playoff_tie_breaker', toDb: get('playoffs', 'Playoff/ranking Tie-Breaker') },
  { section: 'playoffs', label: 'Playoff Reseeding', column: 'playoff_reseeding', toDb: (s) => (s.playoffs['Playoffs'] === 'No playoffs' ? null : s.playoffs['Playoff Reseeding']) },
  { section: 'playoffs', label: 'Lock Eliminated Teams', column: 'lock_eliminated_teams', toDb: (s) => (s.playoffs['Playoffs'] === 'No playoffs' ? null : s.playoffs['Lock Eliminated Teams']) },

  { section: 'league', label: 'Make League Publicly Viewable', column: 'make_league_publicly_viewable', toDb: get('league', 'Make League Publicly Viewable') },
  { section: 'league', label: 'Invite Permissions', column: 'invite_permissions', toDb: get('league', 'Invite Permissions') },
  { section: 'league', label: 'Public Join Approval', column: 'public_join_requires_approval', toDb: (s) => (s.league['Public Join Approval'] === 'Yes' ? 'Yes' : 'No') },
]

export const LEAGUE_SETTINGS_FIELDS = FIELDS

/** 表單設定 → league_settings 欄位（建立與編輯共用） */
export function formToRow(settings) {
  const row = {}
  for (const f of FIELDS) row[f.column] = f.toDb(settings)
  return row
}

/** league_settings 的一列 → 表單設定物件。base＝表單預設值，資料庫那欄是空的就用預設。 */
export function rowToForm(row, base) {
  const form = {}
  for (const f of FIELDS) {
    const baseValue = base[f.section][f.label]
    ;(form[f.section] ||= {})[f.label] = (f.fromDb || pick)(row[f.column], baseValue)
  }
  return form
}
