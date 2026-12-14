import { taiwanDateTimeToUtc, shiftToTaiwan } from './taiwanDate.js'
// 選秀時段規則（建立聯盟、修改設定、重排選秀、時間線查詢共用）：
//   · 選秀時間只能是整點或半點（:00、:30）
//   · 同一個時段（同一個時間點）最多 2 個聯盟，沒有其他間隔限制
// 伺服器端一律要用 validateDraftTime 檢查，不能只靠前端的選單。

export const MIN_LEAD_HOURS = 48 // 選秀時間必須距離現在至少 48 小時（讓成員有時間安排）
export const SLOT_MINUTES = 30
export const MAX_LEAGUES_PER_SLOT = 2
export const DRAFT_MINUTE_OPTIONS = [0, 30]

const SLOT_MS = SLOT_MINUTES * 60 * 1000

/** 毫秒時間戳是否剛好落在整點或半點（台灣 UTC+8 是整數小時，所以直接用 UTC 時間戳判斷即可） */
export const isDraftSlotMs = (ms) => Number.isFinite(ms) && ms % SLOT_MS === 0

/**
 * 資料庫層（觸發器，見 supabase/migrations/20261204）擋下的寫入 → 轉成對應的回應；不是這類錯誤回 null。
 * API 先檢查只能擋大部分情況，兩人同一瞬間搶同一個空位時，由資料庫在寫入當下再擋一次。
 */
export function draftSlotDbError(error) {
  const msg = String(error?.message || '')
  const full = msg.match(/DRAFT_SLOT_FULL:\s*(.*)/)
  if (full) return { status: 409, error: full[1] }
  const invalid = msg.match(/DRAFT_SLOT_INVALID:\s*(.*)/)
  if (invalid) return { status: 400, error: invalid[1] }
  return null
}

/**
 * 現在起算 48 小時後、往上進位到最近的整點／半點，以「台灣時間」的表單字串（'YYYY-MM-DDTHH:mm'）回傳。
 * 選擇器的最早可選時間、表單檢查都用它。台灣沒有夏令時間，直接加 8 小時再讀 UTC 即可，
 * 所以不論使用者的瀏覽器在哪個時區，算出來的都是同一個台灣時間。
 */
export function minDraftTimeLocal(now = Date.now()) {
  const ms = Math.ceil((now + MIN_LEAD_HOURS * 3600 * 1000) / SLOT_MS) * SLOT_MS
  const tw = shiftToTaiwan(ms)
  const p = (n) => String(n).padStart(2, '0')
  return `${tw.getUTCFullYear()}-${p(tw.getUTCMonth() + 1)}-${p(tw.getUTCDate())}T${p(tw.getUTCHours())}:${p(tw.getUTCMinutes())}`
}

/** 表單的 datetime-local 字串（'YYYY-MM-DDTHH:mm'）是否為整點或半點 */
export const isDraftLocalTime = (dt) => typeof dt === 'string' && /T\d{2}:(00|30)(?::00)?$/.test(dt)

/** 一個 datetime-local 字串（'YYYY-MM-DDTHH:mm'，視為台灣時間）→ ISO(UTC)；格式不對回 null */
export function taiwanLocalToIso(dt) {
  if (typeof dt !== 'string') return null
  const m = dt.match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2})?$/)
  if (!m) return null
  const d = taiwanDateTimeToUtc(m[1], m[2])
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/** 目前所有網路選秀聯盟「實際生效」的選秀時間（重排的時段優先）。 */
export async function loadDraftSchedule(supabase) {
  const { data: leagues, error } = await supabase
    .from('league_settings')
    .select('league_id, league_name, live_draft_time')
    .eq('draft_type', 'Live Draft')
  if (error) throw error
  const ids = (leagues || []).map((l) => l.league_id)
  let slots = []
  if (ids.length) {
    const res = await supabase.from('draft_reschedule_slots').select('league_id, queue_number, rescheduled_draft_time').in('league_id', ids)
    if (res.error) throw res.error
    slots = res.data || []
  }
  const slotBy = Object.fromEntries(slots.map((s) => [s.league_id, s]))
  return (leagues || [])
    .map((l) => {
      const time = slotBy[l.league_id]?.rescheduled_draft_time || l.live_draft_time
      const ms = time ? new Date(time).getTime() : NaN
      return { league_id: l.league_id, league_name: l.league_name, draft_time: time, draft_ms: ms, queue_number: slotBy[l.league_id]?.queue_number ?? null }
    })
    .filter((l) => Number.isFinite(l.draft_ms))
    .sort((a, b) => a.draft_ms - b.draft_ms)
}

/** 這個時間點，其他聯盟（不含 excludeLeagueId）已經排了哪些。 */
export const leaguesInSlot = (schedule, ms, excludeLeagueId = null) =>
  schedule.filter((l) => l.draft_ms === ms && l.league_id !== excludeLeagueId)

/**
 * 檢查一個新的選秀時間（ISO 字串）：格式、整點／半點、距離現在至少 48 小時、同一時段不超過 2 個聯盟。
 * 回傳 { ok: true } 或 { ok: false, status, error, conflicts }。
 *   excludeLeagueId：修改既有聯盟時排除自己。  now：測試用，預設現在。
 */
export async function validateDraftTime(supabase, iso, excludeLeagueId = null, now = Date.now()) {
  const ms = new Date(iso).getTime()
  if (!iso || Number.isNaN(ms)) return { ok: false, status: 400, error: '選秀時間格式不正確', conflicts: [] }
  if (!isDraftSlotMs(ms)) return { ok: false, status: 400, error: '選秀時間只能選整點或半點（例如 20:00、20:30）', conflicts: [] }
  if (ms < now + MIN_LEAD_HOURS * 3600 * 1000) return { ok: false, status: 400, error: `選秀時間必須距離現在至少 ${MIN_LEAD_HOURS} 小時`, conflicts: [] }
  const schedule = await loadDraftSchedule(supabase)
  const taken = leaguesInSlot(schedule, ms, excludeLeagueId)
  if (taken.length >= MAX_LEAGUES_PER_SLOT) {
    return {
      ok: false, status: 409,
      error: `這個時段已經有 ${taken.length} 個聯盟選秀（同一時段最多 ${MAX_LEAGUES_PER_SLOT} 個），請改選其他時間`,
      conflicts: taken.map((l) => ({ league_id: l.league_id, league_name: l.league_name })),
    }
  }
  return { ok: true }
}
