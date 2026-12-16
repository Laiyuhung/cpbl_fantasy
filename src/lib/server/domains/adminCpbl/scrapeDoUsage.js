import 'server-only'
// Scrape.do 用量帳本（#117）：每一個會打 Scrape.do 的入口（即時同步、升降登錄、排程補抓、後台手動抓取、
// 數據登錄一鍵帶入、本機腳本）都在結束時寫一筆 scrape_do_usage（含來源），本月用量由資料庫加總（scrape_do_usage_summary）。
//
//   const result = await trackScrapeDo(supabase, 'live', (meter) => ingestGames(supabase, games, { meter }))
//
// · meter 是這次請求自己的計數器（cpblLive.js 的 createScrapeDoMeter），同一個執行個體同時跑兩個請求也不會互相算到
// · 抓取失敗也照樣記：Scrape.do 已經扣了的 credits 不會因為我們這邊出錯就不算
// · 一個請求都沒打（dry-run、官網暫停中、測試替身）就不寫
// · 寫入失敗只記 log，不影響抓取本身
//
// 資料表或函式還沒建立（20270153 還沒在資料庫執行）時，loadScrapeDoUsage 退回舊算法（只加總 cpbl_live_runs），
// 寫入則略過並記 log，所以程式可以比 migration 先部署。
//
// 這個檔案不使用 '@/' 別名，所以 Next.js 與 node 腳本、測試都能直接用。
import { taiwanDayStart, taiwanDateOfMs } from '../../../shared/taiwanDate.js'
import { createScrapeDoMeter } from './cpblLive.js'
import { SCRAPE_DO_SOURCES } from '../../../shared/scrapeDoSources.js'

const TABLE = 'scrape_do_usage'
const SUMMARY_FN = 'scrape_do_usage_summary'

export { SCRAPE_DO_SOURCES }

// 資料表／函式不存在：42P01（表）、42883（函式）、PGRST205／PGRST202（PostgREST 的 schema cache 找不到表／函式）
const MISSING_CODES = new Set(['42P01', '42883', 'PGRST205', 'PGRST202'])
const isMissingRelation = (e) => !!e && MISSING_CODES.has(e.code)

/** 寫一筆用量。meter 沒打過任何請求就不寫。回傳寫入的列（沒寫就 null）；失敗只記 log。 */
export async function recordScrapeDoUsage(supabase, source, meter, { now = new Date(), detail = null } = {}) {
  if (!meter || !meter.calls) return null
  if (!SCRAPE_DO_SOURCES[source]) console.error(`[scrape-do-usage] 未登記的來源：${source}`)
  const row = { used_at: now.toISOString(), source: String(source), calls: meter.calls, credits: meter.credits, remaining: meter.remaining ?? null, detail }
  try {
    const { error } = await supabase.from(TABLE).insert(row)
    if (error) {
      console.error(isMissingRelation(error) ? '[scrape-do-usage] 資料表還沒建立（20270153 尚未執行），這次用量沒有記錄：' : '[scrape-do-usage] 寫入用量失敗：', error.message)
      return null
    }
  } catch (e) {
    console.error('[scrape-do-usage] 寫入用量失敗：', e?.message || e)
    return null
  }
  return row
}

/**
 * 包一段會打 Scrape.do 的工作：建一個這次專用的計數器交給 run(meter)，結束（成功或失敗）都把用量寫進資料庫。
 * opts.now：紀錄時間（預設現在）；opts.detail：要一起存的補充資訊（物件，或 (result) => 物件）；
 * opts.meter：呼叫端想自己看用量時傳一個全新的計數器進來（例如腳本結束時印出），不傳就建一個。
 */
export async function trackScrapeDo(supabase, source, run, opts = {}) {
  const meter = opts.meter || createScrapeDoMeter()
  let result
  try {
    result = await run(meter)
    return result
  } finally {
    const detail = typeof opts.detail === 'function' ? safeDetail(opts.detail, result) : (opts.detail ?? null)
    await recordScrapeDoUsage(supabase, source, meter, { now: opts.now || new Date(), detail })
  }
}
function safeDetail(fn, result) { try { return fn(result) ?? null } catch { return null } }

// ── 本月用量 ─────────────────────────────────────────────────────────
const twDate = taiwanDateOfMs
export const monthStartIso = (now) => taiwanDayStart(`${twDate(now.getTime()).slice(0, 7)}-01`).toISOString()

function withProjection(now, { monthCredits, todayCredits, runs, activeDays, lastRemaining, lastRemainingAt, bySource, source }) {
  const days = Math.max(1, Number(twDate(now.getTime()).slice(8, 10)))
  const daysInMonth = new Date(Number(twDate(now.getTime()).slice(0, 4)), Number(twDate(now.getTime()).slice(5, 7)), 0).getDate()
  return {
    monthCredits, todayCredits, runs,
    lastRemaining, lastRemainingAt,
    // 預估整月：目前每天平均（有開賽的日子）× 整月有比賽的天數，沒有資料就 null
    perActiveDay: activeDays ? Math.round(monthCredits / activeDays) : null,
    projectedMonth: activeDays ? Math.round((monthCredits / Math.max(1, days)) * daysInMonth) : null,
    activeDays,
    bySource,
    source, // ledger＝資料庫加總 scrape_do_usage；legacy＝帳本還沒建立，只算 cpbl_live_runs（即時同步與升降登錄）
  }
}

/**
 * 本月（台灣時間）Scrape.do 用量：資料庫函式 scrape_do_usage_summary 加總所有來源。
 * 回傳 { monthCredits, todayCredits, runs, lastRemaining, lastRemainingAt, perActiveDay, projectedMonth, activeDays, bySource, source }
 */
export async function loadScrapeDoUsage(supabase, now = new Date()) {
  const month = monthStartIso(now)
  const dayStart = taiwanDayStart(twDate(now.getTime())).toISOString()
  const { data, error } = await supabase.rpc(SUMMARY_FN, { p_month_start: month, p_day_start: dayStart })
  if (error) {
    if (!isMissingRelation(error)) throw error
    return loadLegacyUsage(supabase, now, month, dayStart)
  }
  const d = data || {}
  const n = (v) => Number(v) || 0
  const bySource = {}
  for (const [k, v] of Object.entries(d.by_source || {})) bySource[k] = n(v)
  return withProjection(now, {
    monthCredits: n(d.month_credits), todayCredits: n(d.today_credits), runs: n(d.runs), activeDays: n(d.active_days),
    lastRemaining: d.last_remaining === null || d.last_remaining === undefined ? null : Number(d.last_remaining),
    lastRemainingAt: d.last_remaining_at ?? null,
    bySource, source: 'ledger',
  })
}

// 舊算法（帳本還沒建立時）：只有 cpbl_live_runs 有記 credits
async function loadLegacyUsage(supabase, now, month, dayStart) {
  let monthCredits = 0, todayCredits = 0, runs = 0, from = 0
  const perDay = new Map()
  for (;;) {
    const { data, error } = await supabase.from('cpbl_live_runs').select('ran_at, credits').gte('ran_at', month).range(from, from + 999)
    if (error) throw error
    for (const r of data || []) {
      monthCredits += r.credits || 0; runs++
      if (r.ran_at >= dayStart) todayCredits += r.credits || 0
      if (r.credits) perDay.set(twDate(Date.parse(r.ran_at)), (perDay.get(twDate(Date.parse(r.ran_at))) || 0) + r.credits)
    }
    if (!data || data.length < 1000) break
    from += 1000
  }
  const { data: last, error: e2 } = await supabase.from('cpbl_live_runs').select('remaining, ran_at').not('remaining', 'is', null).order('ran_at', { ascending: false }).limit(1)
  if (e2) throw e2
  return withProjection(now, {
    monthCredits, todayCredits, runs, activeDays: perDay.size,
    lastRemaining: last?.[0]?.remaining ?? null, lastRemainingAt: last?.[0]?.ran_at ?? null,
    bySource: null, source: 'legacy',
  })
}
