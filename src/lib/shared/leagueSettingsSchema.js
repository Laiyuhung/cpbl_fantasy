// 聯盟設定的「表單標籤 ↔ 資料庫欄位」對照，只在這裡寫一次。
//   表單（建立／編輯聯盟）用英文標籤當 key：settings[section][label]；資料庫是 league_settings 的欄位。
//   formToRow(settings)        表單 → 要寫進 league_settings 的欄位（建立與編輯共用）
//   rowToForm(row, base, opts) 資料庫列 → 表單設定物件（續開預填、編輯頁載入用；欄位是空的就用 base 的預設值）
//   defaultSettings(...)       建立與編輯聯盟表單的預設值；SETTING_OPTIONS 每個設定的下拉選項（建立與編輯兩份表單共用）
//   buildSettingOptions(...)   SETTING_OPTIONS 加上依賽季表算出的日期選項（開始計分日、季後賽開始日）
//   isAverageBasedCategory(c)  比率型數據（Fantasy Points 計分不能選）
// 新增一個設定只要在 FIELDS 加一筆。
import { normalizeRosterPositions, ROSTER_POSITION_ORDER } from '@/lib/shared/rosterSlots'
import { TRADE_DEADLINE_OPTIONS, DEFAULT_TRADE_DEADLINE } from '@/lib/shared/tradeDeadline'
import { BATTER_STAT_CATEGORIES, PITCHER_STAT_CATEGORIES } from '@/lib/shared/statCategories'
import { taiwanDateTimeToUtc, shiftToTaiwan } from '@/lib/shared/taiwanDate'
import { DRAFT_ORDER_TYPES, DEFAULT_DRAFT_ORDER_TYPE, normalizeDraftOrderType } from '@/lib/shared/draftSequence'
import { manualDeadlineToIso, manualDeadlineFromIso } from '@/lib/shared/manualDraftDeadline'

/** 資料庫接受的選秀方式（league_settings_draft_type_check，20270178）。'Manual Entry'＝手動登錄（#503／#511） */
export const DRAFT_TYPES = ['Live Draft', 'Manual Entry']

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

/** toTaiwanIso 的反向：ISO（UTC）→ 台灣時間的 datetime-local 字串 'YYYY-MM-DDTHH:mm'；空值或格式不對回 ''。
 *  不用瀏覽器的時區：表單上的選秀時間一律是台灣時間（送出時 toTaiwanIso 也當台灣時間解讀）。 */
export function fromTaiwanIso(iso) {
  if (!iso) return ''
  const tw = shiftToTaiwan(iso)
  return Number.isNaN(tw.getTime()) ? '' : tw.toISOString().slice(0, 16)
}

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
  // 選秀順位方式（#503）：線上即時選秀與手動登錄共用（手動登錄用來決定第 1 輪順序＝Waiver 順位，設計文件 2.2）；
  // 其他選秀方式一律存預設的S型；資料庫欄位是 not null default 'snake'
  { section: 'general', label: 'Draft Order Type', column: 'draft_order_type', toDb: (s) => (DRAFT_TYPES.includes(s.general['Draft Type']) ? normalizeDraftOrderType(s.general['Draft Order Type']) : DEFAULT_DRAFT_ORDER_TYPE), fromDb: (v, base) => normalizeDraftOrderType(pick(v, base)) },
  { section: 'general', label: 'Live Draft Pick Time', column: 'live_draft_pick_time', toDb: (s) => (s.general['Draft Type'] === 'Live Draft' ? s.general['Live Draft Pick Time'] : null) },
  { section: 'general', label: 'Live Draft Time', column: 'live_draft_time', toDb: (s) => (s.general['Draft Type'] === 'Live Draft' ? toTaiwanIso(s.general['Live Draft Time']) : null), fromDb: (v, _base, o) => (o.keepDates ? (o.liveDraftTime ?? fromTaiwanIso(v)) : '') }, // 續開：新賽季的選秀時間要重新選；編輯頁：資料庫時間轉成台灣時間的表單格式
  // 手動登錄的登錄期限（#503／#511，20270178）：表單是台灣日期 'YYYY-MM-DD'，存當天 23:59 的時間點；線上即時選秀存 null。
  // 續開不沿用（和選秀時間一樣要重選）；編輯頁轉回台灣日期。
  { section: 'general', label: 'Manual Draft Deadline', column: 'manual_draft_deadline', toDb: (s) => (s.general['Draft Type'] === 'Manual Entry' ? manualDeadlineToIso(s.general['Manual Draft Deadline']) : null), fromDb: (v, _base, o) => (o.keepDates ? manualDeadlineFromIso(v) : '') },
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

  { section: 'scoring', label: 'Start Scoring On', column: 'start_scoring_on', toDb: get('scoring', 'Start Scoring On'), fromDb: (v, base, o) => (o.keepDates ? pick(v, base) : base) }, // 續開：新賽季的日期由表單依可選日期決定；編輯頁沿用資料庫的值
  { section: 'scoring', label: 'Batter Stat Categories', column: 'batter_stat_categories', toDb: (s) => copyList(s.scoring['Batter Stat Categories']) }, // 保持前端傳來的順序
  { section: 'scoring', label: 'Pitcher Stat Categories', column: 'pitcher_stat_categories', toDb: (s) => copyList(s.scoring['Pitcher Stat Categories']) },

  { section: 'playoffs', label: 'Playoffs', column: 'playoffs', toDb: get('playoffs', 'Playoffs') },
  { section: 'playoffs', label: 'Playoffs start', column: 'playoffs_start', toDb: (s) => (s.playoffs['Playoffs'] === 'No playoffs' ? null : s.playoffs['Playoffs start']), fromDb: (v, base, o) => (o.keepDates ? pick(v, base) : base) },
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

/**
 * 寫進資料庫前，拿掉「沒有改變」的 draft_order_type（#503）。
 *   欄位是 20270172 migration 才新增的；沒有改變就不送，網站先部署、migration 還沒套用時，S型聯盟（所有既有聯盟）的建立與編輯照常運作。
 *   建立聯盟傳 currentRow = null（預設是S型，選S型就不送）；編輯傳目前的 league_settings 列（值相同就不送，改了才送）。
 */
export function omitUnchangedDraftOrderType(row, currentRow = null) {
  if (!row || !('draft_order_type' in row)) return row
  const current = normalizeDraftOrderType(currentRow?.draft_order_type)
  if (normalizeDraftOrderType(row.draft_order_type) !== current) return row
  const rest = { ...row }
  delete rest.draft_order_type
  return rest
}

/**
 * 伺服器檢查選秀方式：值有改變（建立聯盟時 current 傳 null）就必須是目前表單可選的選項（SETTING_OPTIONS['Draft Type']）。
 * 「手動登錄」在畫面完成（#503 P5）之前不開放，直接呼叫 API 也不能建立手動登錄聯盟，避免卡在選秀前、沒有登錄功能可用。
 * 沒有改變就不檢查（舊資料不受影響）。回傳錯誤訊息或 null。
 */
export function draftTypeChangeError(next, current = null) {
  if (current !== null && current !== undefined && next === current) return null
  if (SETTING_OPTIONS['Draft Type'].includes(next)) return null
  return `選秀方式只能選：${SETTING_OPTIONS['Draft Type'].map((v) => ({ 'Live Draft': '線上即時選秀', 'Manual Entry': '手動登錄' }[v] || v)).join('、')}`
}

/**
 * 寫進資料庫前，拿掉「沒有值、原本也沒有值」的 manual_draft_deadline（#503／#511）。
 *   欄位是 20270178 migration 才新增的；線上即時選秀一律是 null，不送這個欄位，網站先部署、migration 還沒套用時建立與編輯照常運作。
 *   建立聯盟傳 currentRow = null；編輯傳目前的 league_settings 列（原本有值、現在要清成 null 時仍然要送）。
 */
export function omitUnchangedManualDraftDeadline(row, currentRow = null) {
  if (!row || !('manual_draft_deadline' in row)) return row
  if (row.manual_draft_deadline !== null && row.manual_draft_deadline !== undefined) return row
  if (currentRow?.manual_draft_deadline !== null && currentRow?.manual_draft_deadline !== undefined) return row
  const rest = { ...row }
  delete rest.manual_draft_deadline
  return rest
}

/**
 * league_settings 的一列 → 表單設定物件。base＝表單預設值，資料庫那欄是空的就用預設。
 * opts.keepDates：true（編輯頁）沿用資料庫的開始計分日／季後賽開始日／選秀時間（選秀時間轉成台灣時間；opts.liveDraftTime 可覆寫）；
 *   false（續開）這三個一律用預設／留空，由表單依新賽季決定。
 */
export function rowToForm(row, base, opts = {}) {
  const form = {}
  for (const f of FIELDS) {
    const baseValue = base[f.section][f.label]
    ;(form[f.section] ||= {})[f.label] = (f.fromDb || pick)(row[f.column], baseValue, opts)
  }
  return form
}

/**
 * 建立與編輯聯盟表單的預設設定（編輯頁：資料庫某欄是空的時候用）。
 * 日期不寫死：開始計分日、季後賽開始日由呼叫端依賽季表傳入（沒有就空字串，表單會要求選）。
 * 聯盟名稱預設空白，兩份表單都會要求填。
 */
export function defaultSettings({ startScoring = '', playoffsStart = '', leagueName = '' } = {}) {
  return {
    general: { 'League Name': leagueName, 'Draft Type': 'Live Draft', 'Draft Order Type': DEFAULT_DRAFT_ORDER_TYPE, 'Live Draft Pick Time': '1 Minute', 'Live Draft Time': '', 'Manual Draft Deadline': '', 'Max Teams': '6', 'Scoring Type': 'Head-to-Head' },
    acquisitions: { 'Trade Deadline': DEFAULT_TRADE_DEADLINE, 'Max Acquisitions per Week': '6' },
    waivers: { 'Waiver Players Time': '2 days', [ALLOW_DIRECT_TO_NA_KEY]: 'No', 'Post Draft Waiver Time': '1 day' },
    trading: { 'Trade Review': 'League votes', 'Trade Reject Time': '2 days', 'Trade Reject percentage needed': '50%' },
    roster: {
      'Min Innings pitched per team per week': '20', 'Foreigner On Team Limit': '4', 'Foreigner Active Limit': '3',
      'Roster Positions': Object.fromEntries(ROSTER_POSITION_ORDER.map((p) => [p, 1])),
    },
    scoring: { 'Start Scoring On': startScoring, 'Batter Stat Categories': [], 'Pitcher Stat Categories': [] },
    playoffs: { 'Playoffs': '4 teams - 2 weeks', 'Playoffs start': playoffsStart, 'Playoff/ranking Tie-Breaker': 'Higher seed wins', 'Playoff Reseeding': 'Yes', 'Lock Eliminated Teams': 'Yes' },
    league: { 'Make League Publicly Viewable': 'No', 'Public Join Approval': 'No', 'Invite Permissions': 'Commissioner Only' },
  }
}

/** 每個設定的下拉選項。'Start Scoring On'、'Playoffs start' 是依賽季表動態決定的，由頁面傳入（這裡留空，不寫死年份）。 */
export const SETTING_OPTIONS = {
  'League Name': [],
  // 「手動登錄」（'Manual Entry'）在畫面完成時（#503 P5）開放；建立與編輯表單、伺服器都只接受這裡列的選項
  'Draft Type': ['Live Draft', 'Manual Entry'],
  'Draft Order Type': DRAFT_ORDER_TYPES,
  'Live Draft Pick Time': ['30 Seconds', '1 Minute', '2 Minutes', '3 Minutes'],
  'Manual Draft Deadline': [],
  'Max Teams': ['4', '6', '8', '10'],
  'Scoring Type': ['Head-to-Head', 'Head-to-Head One Win', 'Head-to-Head Fantasy Points'],
  'Trade Deadline': TRADE_DEADLINE_OPTIONS,
  'Waiver Players Time': ['0 days', '1 day', '2 days', '3 days', '4 days', '5 days', '6 days', '7 days'],
  [ALLOW_DIRECT_TO_NA_KEY]: ['Yes', 'No'],
  'Trade Review': ['League votes', 'Commissioner reviews', 'No review'],
  'Trade Reject Time': ['1 day', '2 days', '3 days'],
  'Trade Reject percentage needed': ['10%', '20%', '30%', '40%', '50%', '60%', '70%', '80%', '90%', '100%'],
  'Post Draft Waiver Time': ['1 day', '2 days', '3 days'],
  'Max Acquisitions per Week': ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'No maximum'],
  'Min Innings pitched per team per week': ['0', '5', '10', '15', '20', '25', '30', '35', '40', '45', '50'],
  'Foreigner On Team Limit': ['No limit', '0', '1', '2', '3', '4', '5', '6', '7'],
  'Foreigner Active Limit': ['No limit', '0', '1', '2', '3', '4', '5', '6', '7'],
  'Start Scoring On': [],
  'Batter Stat Categories': BATTER_STAT_CATEGORIES,
  'Pitcher Stat Categories': PITCHER_STAT_CATEGORIES,
  'Playoffs': ['2 teams - 1 week', '4 teams - 2 weeks', '6 teams - 3 weeks', '8 teams - 3 weeks'],
  'Playoffs start': [],
  'Playoff/ranking Tie-Breaker': ['Higher seed wins', 'Head-to-head'],
  'Playoff Reseeding': ['Yes', 'No'],
  'Lock Eliminated Teams': ['Yes', 'No'],
  'Make League Publicly Viewable': ['Yes', 'No'],
  'Public Join Approval': ['Yes', 'No'],
  'Invite Permissions': ['Commissioner Only', 'Managers can invite'],
}

/**
 * 表單實際用的下拉選項：SETTING_OPTIONS ＋ 依賽季表算出的日期選項。
 *   startScoring／playoffsStart：/api/league-settings/start-dates 的 options／playoffsStartOptions（沒有就空陣列）
 *   current：編輯頁傳入目前的表單設定；聯盟目前的值（例如舊賽季的日期、舊的交易截止日）不在清單內時排在最前面，
 *            下拉選單才不會是空白。建立聯盟不傳（只能選清單內的值）。
 */
export function buildSettingOptions({ startScoring = [], playoffsStart = [], current = null } = {}) {
  const withCurrent = (value, list) => (current && value && !list.includes(value) ? [value, ...list] : list)
  return {
    ...SETTING_OPTIONS,
    'Start Scoring On': withCurrent(current?.scoring?.['Start Scoring On'], startScoring || []),
    'Playoffs start': withCurrent(current?.playoffs?.['Playoffs start'], playoffsStart || []),
    'Trade Deadline': withCurrent(current?.acquisitions?.['Trade Deadline'], SETTING_OPTIONS['Trade Deadline']),
  }
}

/** 比率型數據：計分方式是 Head-to-Head Fantasy Points 時不能選（切換成 Fantasy Points 時會自動移除） */
export const AVERAGE_BASED_CATEGORIES = [
  'Batting Average (AVG)',
  'On-base Percentage (OBP)',
  'Slugging Percentage (SLG)',
  'On-base + Slugging Percentage (OPS)',
  'Earned Run Average (ERA)',
  '(Walks + Hits)/ Innings Pitched (WHIP)',
  'Winning Percentage (WIN%)',
  'Strikeouts per Nine Innings (K/9)',
  'Walks Per Nine Innings (BB/9)',
  'Strikeout to Walk Ratio (K/BB)',
  'Hits Per Nine Innings (H/9)',
  'On-base Percentage Against (OBPA)',
]

export const isAverageBasedCategory = (category) => AVERAGE_BASED_CATEGORIES.includes(category)

/** 多選（數據類別）勾選後依選項清單的順序排列，存進資料庫的順序與畫面一致 */
export function sortByOptions(values, options) {
  if (!Array.isArray(options) || options.length === 0) return values
  return [...values].sort((a, b) => options.indexOf(a) - options.indexOf(b))
}
