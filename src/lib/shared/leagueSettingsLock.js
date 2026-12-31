// 聯盟設定「哪個階段哪些欄位不能改」的唯一資料來源：編輯設定頁（畫面鎖定）、PUT /api/league-settings（伺服器逐欄擋）、
// 使用教學（聯盟經理專區）都用這裡，不要各寫一份。純函式，前後端共用。
//
// 階段與規則：
//   · 選秀前（pre-draft）：全部可改；但選秀順序一旦產生，「選秀方式」「選秀時間」「每次選秀時限」與「選秀順位方式」鎖定
//     （選秀方式另有資料庫觸發器擋，20270178）。
//   · 手動登錄開始後（登錄草稿存在，#503／#511）：OFFLINE_DRAFT_LOCKED_KEYS 鎖定，登錄期限不鎖（管理員可以延長）。
//     草稿要到 P3 才有；這裡先把原因與欄位定好，呼叫端傳 hasOfflineDraft（還沒有草稿功能時一律 false）。
//   · 選秀進行中、選秀後・開季前：POST_DRAFT_LOCKED_FIELDS 的 16 個欄位鎖定（改了會讓已選好的陣容、對戰表或計分前後不一致），其餘仍可改。
//   · 賽季中、季後賽、已結束：只能改聯盟名稱（伺服器另外在 route 裡處理，這裡也回報為鎖定）。
//   · 其他狀態（例如選秀時間被重置後）：沿用畫面原本的做法，不額外鎖定。
import { LEAGUE_SETTINGS_FIELDS, formToRow, rowToForm, defaultSettings } from '@/lib/shared/leagueSettingsSchema'
import { normalizeRosterPositions } from '@/lib/shared/rosterSlots'

/** key 是設定欄位名稱（表單的英文標籤）、label 是畫面上的中文名稱（和 components/leagueForm/labels.js 一致，有測試對照） */
export const POST_DRAFT_LOCKED_FIELDS = [
  { key: 'Draft Type', label: '選秀方式' },
  { key: 'Draft Order Type', label: '選秀順位方式' },
  { key: 'Start Scoring On', label: '開始計分日' },
  { key: 'Live Draft Pick Time', label: '每次選秀時限' },
  { key: 'Live Draft Time', label: '選秀時間' },
  { key: 'Max Teams', label: '隊伍數' },
  { key: 'Scoring Type', label: '計分方式' },
  { key: 'Post Draft Waiver Time', label: '選秀後 Waiver 期間' },
  { key: 'Roster Positions', label: '陣容守位' },
  { key: 'Foreigner On Team Limit', label: '外籍球員名單上限' },
  { key: 'Foreigner Active Limit', label: '外籍球員 Active 上限' },
  { key: 'Batter Stat Categories', label: '打者數據項目' },
  { key: 'Pitcher Stat Categories', label: '投手數據項目' },
  { key: 'Make League Publicly Viewable', label: '公開聯盟' },
  { key: 'Public Join Approval', label: '加入需管理員審核' },
  { key: 'Invite Permissions', label: '邀請權限' },
]

/** 選秀順序產生後鎖定的欄位（順位方式已經決定了整份籤表，不能再改；選秀方式改了籤表就沒有意義，#524 審查 ②、20270178） */
export const DRAFT_ORDER_LOCKED_KEYS = ['Draft Type', 'Live Draft Pick Time', 'Live Draft Time', 'Draft Order Type']

/** 手動登錄開始後（登錄草稿存在）鎖定的欄位（設計文件 2.8）：改了會讓草稿的輪數、隊伍與外籍規則和設定不一致 */
export const OFFLINE_DRAFT_LOCKED_KEYS = ['Draft Type', 'Draft Order Type', 'Max Teams', 'Roster Positions', 'Foreigner On Team Limit', 'Foreigner Active Limit']

/** 資料庫實際存的是 'in season'（有空格），還有 playoffs／post-season／finished，都視為賽季中（只能改名稱） */
export const SEASON_STATUSES = ['in season', 'in-season', 'playoffs', 'post-season', 'finished']

/** 選秀進行中與選秀後・開季前：同樣鎖定那 16 個欄位 */
export const POST_DRAFT_STATUSES = ['drafting now', 'post-draft & pre-season']

/**
 * 「選秀順序已產生」的判斷（編輯頁與伺服器共用同一個，兩邊才不會不一致）：
 * draft_picks 有任何一筆就算（籤表剛產生時 player_id 全是 null，還沒有人選也算已產生；#469）。
 * 和選秀領域的 initDraft（已有籤表就回 DRAFT_EXISTS）、聯盟設定檢視頁的 hasDraftOrder 是同一個意思。
 * 重設選秀時間（fn_reset_failed_drafts）會把籤表整個刪掉，之後自然回到 false。
 */
export function hasDraftOrderFromPicks(picks) {
  return Array.isArray(picks) && picks.length > 0
}

/**
 * 這個欄位現在被鎖定嗎？回傳鎖定原因：'season'（賽季中只能改名稱）、'post-draft'（選秀後鎖定的欄位）、
 * 'offline-draft'（手動登錄已開始）、'draft-order'（選秀順序已產生）；沒有鎖回 null。
 * 手動登錄開始時也會產生空籤表（hasDraftOrder 也是 true），所以 'offline-draft' 排在 'draft-order' 前面，訊息才會提示「先放棄草稿」。
 */
export function settingLockReason({ status, hasDraftOrder = false, hasOfflineDraft = false, key }) {
  if (key === 'League Name') return null // 聯盟名稱任何階段都可以改
  if (SEASON_STATUSES.includes(status)) return 'season'
  if (POST_DRAFT_STATUSES.includes(status) && POST_DRAFT_LOCKED_FIELDS.some((f) => f.key === key)) return 'post-draft'
  if (hasOfflineDraft && OFFLINE_DRAFT_LOCKED_KEYS.includes(key)) return 'offline-draft'
  if (hasDraftOrder && DRAFT_ORDER_LOCKED_KEYS.includes(key)) return 'draft-order'
  return null
}

export const isSettingLocked = (args) => settingLockReason(args) !== null

// ── 比對「值有沒有真的改變」：用資料庫欄位的格式比，'10' 與 10、欄位順序不同的陣列、舊資料的空值都不算改動 ──
const isNil = (v) => v === null || v === undefined
function stable(v) {
  if (isNil(v)) return 'null'
  if (Array.isArray(v)) return JSON.stringify([...v].map((x) => (typeof x === 'string' ? x : stable(x))).sort())
  if (typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${k}:${stable(v[k])}`).join(',')}}`
  return String(v)
}
export function sameValue(column, a, b) {
  if ((column === 'live_draft_time' || column === 'manual_draft_deadline') && !isNil(a) && !isNil(b)) {
    const ta = new Date(a).getTime(), tb = new Date(b).getTime()
    if (!Number.isNaN(ta) && !Number.isNaN(tb)) return ta === tb
  }
  if (column === 'roster_positions') return stable(normalizeRosterPositions(a)) === stable(normalizeRosterPositions(b))
  return stable(a) === stable(b)
}

const LABEL_BY_KEY = Object.fromEntries(POST_DRAFT_LOCKED_FIELDS.map((f) => [f.key, f.label]))

/**
 * 儲存設定前的逐欄檢查：回傳「被鎖定、而且值真的被改動」的欄位 [{ key, label, reason }]。
 *   oldRow      league_settings 目前的列（資料庫格式）
 *   newSettings 前端送來的整份表單設定（和編輯頁送出的格式相同）
 * 舊值先經過和編輯頁載入時相同的轉換（rowToForm → formToRow），所以空值會補預設、舊的 NA 格鍵會統一，
 * 編輯頁原樣送回來的值不會被誤判成改動。
 */
export function lockedSettingViolations({ status, hasDraftOrder = false, hasOfflineDraft = false, oldRow, newSettings }) {
  const oldNorm = formToRow(rowToForm(oldRow || {}, defaultSettings(), { keepDates: true }))
  const newNorm = formToRow(newSettings)
  const out = []
  for (const f of LEAGUE_SETTINGS_FIELDS) {
    const reason = settingLockReason({ status, hasDraftOrder, hasOfflineDraft, key: f.label })
    if (!reason || f.label === 'League Name') continue
    if (!sameValue(f.column, oldNorm[f.column], newNorm[f.column])) out.push({ key: f.label, label: LABEL_BY_KEY[f.label] || f.label, reason })
  }
  return out
}

/** 給使用者看的中文訊息 */
export function lockedViolationMessage(violations) {
  const draftOrder = violations.filter((v) => v.reason === 'draft-order').map((v) => v.label)
  const postDraft = violations.filter((v) => v.reason === 'post-draft').map((v) => v.label)
  const offline = violations.filter((v) => v.reason === 'offline-draft').map((v) => v.label)
  const parts = []
  if (postDraft.length) parts.push(`選秀後這些設定已鎖定，不能修改：${postDraft.join('、')}`)
  if (offline.length) parts.push(`手動登錄已經開始，這些設定不能修改（請先放棄草稿）：${offline.join('、')}`)
  if (draftOrder.length) parts.push(`選秀順序已產生，這些設定不能修改：${draftOrder.join('、')}`)
  return parts.join('；')
}
