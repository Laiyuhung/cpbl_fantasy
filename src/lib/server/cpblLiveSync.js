import 'server-only'
// 中職「比賽中即時同步」：每分鐘由排程（資料庫 pg_cron → /api/cron/cpbl-ingest?mode=live）叫一次，
// 這裡決定「這一分鐘哪幾場該抓」並抓進資料庫。玩家仍然只讀資料庫（cpbl_game_boxscores），不碰官網。
//
// 每場比賽的階段與頻率（都可在後台 /admin/live-sync 調整）：
//   賽前   開賽前 pre_minutes（預設 40）分鐘起，每 pre_interval_min（5）分鐘抓一次
//   比賽中 開賽後每 live_interval_min（3）分鐘抓一次，直到官網顯示結束
//   賽後   結束後每 post_interval_min（5）分鐘抓一次，持續 post_minutes（30）分鐘（吃掉官網賽後的記分更正），之後不再抓
//   延賽   官網狀態寫「延賽／取消…」→ 立刻停止，不再抓
//   卡住   開賽後 stall_minutes（40）分鐘比分／局數／出局／球數都沒變（雨延、暫停）→ 降成每 stalled_interval_min（15）分鐘；
//          不再拉長，一直維持這個間隔直到開賽後 8 小時為止（可能復賽）
//   二軍   include_minor 打開時：開賽 3 小時後起每 30 分鐘抓到結束為止（不做賽前、賽中輪詢，省額度）
//
// 安全閥（任何一個觸發就整輪不抓，並留下紀錄）：總開關、官網斷路器、本月用量上限、Scrape.do 剩餘額度下限、
// 同時只允許一輪在跑（鎖）。
//
// 這個檔案不使用 '@/' 別名，所以 Next.js 與 node 測試腳本都能直接用。
import { taiwanDayStart } from '../shared/taiwanDate.js'
import { ingestGames, getBlockedUntil, keyOf, twDate, isMissingColumn } from './cpblIngest.js'
import { syncGameLineups } from './lineupSync.js'
import { notifyHighlights } from './highlightNotify.js'
import { kindCodeOf, SIM_REMARK, CURRENT_TABLE } from '../shared/cpblScheduleTables.js'
import { getScrapeDoUsage } from './cpblLive.js'
import { friendlyError } from '../shared/apiError.js'

export const DEFAULT_CONFIG = {
  enabled: false,
  pre_minutes: 40,
  pre_interval_min: 5,
  live_interval_min: 3,
  post_interval_min: 5,
  post_minutes: 30,
  include_minor: false,
  max_games_per_run: 6,
  sync_lineup: true,
  stall_minutes: 40,
  stalled_interval_min: 15,
  monthly_credit_cap: 175000,
  min_remaining_credits: 5000,
}
// 設定欄位的合法範圍（跟資料表的 check 一樣）
const INT_RULES = {
  pre_minutes: [0, 180], pre_interval_min: [1, 60], live_interval_min: [1, 60], post_interval_min: [1, 60],
  post_minutes: [0, 240], stall_minutes: [0, 600], stalled_interval_min: [1, 120], max_games_per_run: [1, 20], monthly_credit_cap: [0, 100000000], min_remaining_credits: [0, 100000000],
}
const BOOL_KEYS = ['enabled', 'include_minor', 'sync_lineup']
const LABELS = {
  enabled: '總開關', pre_minutes: '賽前開始分鐘', pre_interval_min: '賽前間隔', live_interval_min: '比賽中間隔', post_interval_min: '賽後間隔',
  post_minutes: '賽後持續分鐘', include_minor: '包含二軍', sync_lineup: '同步先發打序', stall_minutes: '判定卡住分鐘', stalled_interval_min: '卡住時的間隔', max_games_per_run: '每輪最多場數', monthly_credit_cap: '本月用量上限', min_remaining_credits: '剩餘額度下限',
}

const MIN = 60 * 1000
const SLACK_MS = 25 * 1000        // 排程每分鐘一次、會有幾秒誤差：差 25 秒內就算到期，避免 3 分鐘變成 4 分鐘
const MAX_LIVE_HOURS = 8          // 開賽超過幾小時還沒結束就不再抓（取消／保留的比賽）
const MINOR_START_DELAY_MIN = 180 // 二軍：開賽多久後才開始抓
const MINOR_INTERVAL_MIN = 30
const LOCK_KEY = 'live_lock'
const LOCK_MS = 120 * 1000 // 比一輪最長可能的執行時間長，避免上一輪還在跑、下一輪就把鎖搶走
const PHASE_RANK = { live: 0, pre: 1, post: 2, stalled: 3, minor: 4 }
const POSTPONED_RE = /延賽|取消|不比賽|雨天|保留/ // 官網的狀態文字

/** 驗證並整理要儲存的設定（只收已知欄位）。回傳 { value } 或 { error }。 */
export function validateConfig(input) {
  const value = {}
  for (const k of BOOL_KEYS) if (k in input) {
    if (typeof input[k] !== 'boolean') return { error: `「${LABELS[k]}」要是開或關` }
    value[k] = input[k]
  }
  for (const [k, [lo, hi]] of Object.entries(INT_RULES)) if (k in input) {
    const n = Number(input[k])
    if (!Number.isInteger(n) || n < lo || n > hi) return { error: `「${LABELS[k]}」要是 ${lo}～${hi} 的整數` }
    value[k] = n
  }
  return { value }
}

export async function loadConfig(supabase) {
  const { data, error } = await supabase.from('cpbl_live_config').select('*').eq('id', 1).maybeSingle()
  if (error) throw error
  return { ...DEFAULT_CONFIG, ...(data || {}) }
}

/**
 * 單場比賽現在處於哪個階段、該不該抓。純函式，方便測試。
 * game：{ kindCode, start: Date }；row：資料庫裡這場的紀錄（沒有就 undefined）：{ finished, fetched_at, finished_at, last_error_at }
 * 回傳 { phase, due, intervalMin, nextAt, note }
 *   phase：waiting（還沒到窗口）／pre／live／post／minor／done（賽後窗口已過）／stale（超過上限）／skip（不抓，例如二軍沒開）
 */
export function planGame(game, row, cfg, now = new Date()) {
  const t = now.getTime()
  const start = game.start?.getTime()
  if (!start) return { phase: 'skip', due: false, note: '賽程沒有開賽時間' }
  const lastMs = Math.max(row?.fetched_at ? Date.parse(row.fetched_at) : 0, row?.last_error_at ? Date.parse(row.last_error_at) : 0)
  const decide = (phase, intervalMin, windowStartMs) => {
    const iv = intervalMin * MIN
    const nextMs = lastMs ? Math.max(lastMs + iv, windowStartMs) : windowStartMs
    return { phase, due: t >= nextMs - SLACK_MS, intervalMin, nextAt: new Date(nextMs).toISOString() }
  }
  const finished = !!row?.finished
  if (!finished && POSTPONED_RE.test(row?.status_text || '')) return { phase: 'postponed', due: false, note: `官網狀態：${row.status_text}` }

  if (game.kindCode === 'D') {
    if (!cfg.include_minor) return { phase: 'skip', due: false, note: '二軍未啟用' }
    if (finished) return { phase: 'done', due: false }
    const from = start + MINOR_START_DELAY_MIN * MIN
    if (t < from) return { phase: 'waiting', due: false, nextAt: new Date(from).toISOString() }
    if (t > start + MAX_LIVE_HOURS * 3600 * 1000) return { phase: 'stale', due: false }
    return decide('minor', MINOR_INTERVAL_MIN, from)
  }

  if (finished) {
    const fin = row.finished_at ? Date.parse(row.finished_at) : 0
    if (!fin || t > fin + cfg.post_minutes * MIN) return { phase: 'done', due: false }
    return decide('post', cfg.post_interval_min, fin)
  }
  const preFrom = start - cfg.pre_minutes * MIN
  if (t < preFrom) return { phase: 'waiting', due: false, nextAt: new Date(preFrom).toISOString() }
  if (t > start + MAX_LIVE_HOURS * 3600 * 1000) return { phase: 'stale', due: false }
  if (t < start) return decide('pre', cfg.pre_interval_min, preFrom)
  // 開賽後比分、局數、出局、球數都沒變很久 → 比賽暫停或停擺，不必再每 3 分鐘抓
  const lastMove = Math.max(start, row?.progress_at ? Date.parse(row.progress_at) : 0)
  if (cfg.stall_minutes > 0 && row?.progress_at && t - lastMove >= cfg.stall_minutes * MIN) {
    const d = decide('stalled', cfg.stalled_interval_min, start)
    return { ...d, note: `已 ${Math.round((t - lastMove) / MIN)} 分鐘沒有進度` }
  }
  return decide('live', cfg.live_interval_min, start)
}

// ── 讀今天附近的比賽與資料庫現況 ──────────────────────────────────────
const SCHEDULE_COLS = 'date, game_no, time, is_postponed, major_game, stage, remark, away, home'

/** 前一天到後一天（台灣日期）的比賽（涵蓋跨午夜）。排除延賽與模擬賽程。 */
export async function loadNearbyGames(supabase, now = new Date()) {
  const dates = [-1, 0, 1].map((d) => twDate(now.getTime() + d * 86400 * 1000))
  const { data, error } = await supabase.from(CURRENT_TABLE).select(SCHEDULE_COLS).in('date', dates).eq('is_postponed', false).order('time', { ascending: true }).order('game_no', { ascending: true })
  if (error) throw error
  const seen = new Set()
  const out = []
  for (const r of data || []) {
    if (r.remark === SIM_REMARK) continue
    const g = { season: Number(String(r.date).slice(0, 4)), kindCode: kindCodeOf(r), gameNo: r.game_no, date: String(r.date).slice(0, 10), start: r.time ? new Date(r.time) : null, away: r.away, home: r.home }
    const k = keyOf(g.season, g.kindCode, g.gameNo)
    if (seen.has(k)) continue
    seen.add(k)
    out.push(g)
  }
  return { games: out, dates }
}

async function loadRows(supabase, dates) {
  const q = (cols) => supabase.from('cpbl_game_boxscores').select(cols).in('game_date', dates)
  const base = 'season, kind_code, game_no, finished, fetched_at, finished_at, last_error, last_error_at, fetch_count, status_text'
  let { data, error } = await q(`${base}, progress_at`)
  if (isMissingColumn(error)) ({ data, error } = await q(base)) // 20270101 還沒執行
  if (error) throw error
  return new Map((data || []).map((r) => [keyOf(r.season, r.kind_code, r.game_no), r]))
}

/** 這一刻每場比賽的計畫。回傳 [{ game, key, row, ...plan }]，依階段優先順序（比賽中 > 賽前 > 賽後 > 二軍）與開賽時間排序。 */
export async function planNow(supabase, cfg, now = new Date()) {
  const { games, dates } = await loadNearbyGames(supabase, now)
  const rows = await loadRows(supabase, dates)
  return games.map((game) => {
    const key = keyOf(game.season, game.kindCode, game.gameNo)
    const row = rows.get(key)
    return { game, key, row, ...planGame(game, row, cfg, now) }
  }).sort((a, b) => (PHASE_RANK[a.phase] ?? 9) - (PHASE_RANK[b.phase] ?? 9) || (a.game.start - b.game.start) || (a.game.gameNo - b.game.gameNo))
}

// ── 用量 ──────────────────────────────────────────────────────────────
const monthStartIso = (now) => taiwanDayStart(`${twDate(now.getTime()).slice(0, 7)}-01`).toISOString()

export async function loadUsage(supabase, now = new Date()) {
  const month = monthStartIso(now)
  const dayStart = taiwanDayStart(twDate(now.getTime())).toISOString()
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
  const days = Math.max(1, Number(twDate(now.getTime()).slice(8, 10)))
  const daysInMonth = new Date(Number(twDate(now.getTime()).slice(0, 4)), Number(twDate(now.getTime()).slice(5, 7)), 0).getDate()
  const activeDays = perDay.size
  return {
    monthCredits, todayCredits, runs,
    lastRemaining: last?.[0]?.remaining ?? null, lastRemainingAt: last?.[0]?.ran_at ?? null,
    // 預估整月：目前每天平均（有開賽的日子）× 整月有比賽的天數，沒有資料就 null
    perActiveDay: activeDays ? Math.round(monthCredits / activeDays) : null,
    projectedMonth: activeDays ? Math.round((monthCredits / Math.max(1, days)) * daysInMonth) : null,
    activeDays,
  }
}

// ── 一輪 ──────────────────────────────────────────────────────────────
export async function claimLock(supabase, now) {
  const epoch = new Date(0).toISOString()
  const a = await supabase.from('cpbl_scrape_state').upsert({ key: LOCK_KEY, updated_at: epoch }, { onConflict: 'key', ignoreDuplicates: true })
  if (a.error) throw a.error
  const { data, error } = await supabase.from('cpbl_scrape_state').update({ updated_at: now.toISOString() }).eq('key', LOCK_KEY).lt('updated_at', new Date(now.getTime() - LOCK_MS).toISOString()).select('key')
  if (error) throw error
  return (data || []).length > 0
}
// 只有「持有者」能釋放：claimLock 寫入的 updated_at（本輪開始時間）就是持有憑證。
// 如果這一輪跑太久、鎖已經被下一輪搶走，這裡的條件就不成立，不會把別人的鎖解掉。
export async function releaseLock(supabase, now) {
  await supabase.from('cpbl_scrape_state').update({ updated_at: new Date(0).toISOString() }).eq('key', LOCK_KEY).eq('updated_at', now.toISOString())
}

// 沒事發生的狀態不寫紀錄（每分鐘一次會灌爆）；有該抓的卻被擋下的狀態，同一種 15 分鐘內只記一次
const QUIET = new Set(['idle', 'disabled', 'locked'])
async function logRun(supabase, rec) {
  if (QUIET.has(rec.status)) return
  if (['paused', 'capped', 'low_credits'].includes(rec.status)) {
    const { data } = await supabase.from('cpbl_live_runs').select('status, ran_at').order('ran_at', { ascending: false }).limit(1)
    const prev = data?.[0]
    if (prev && prev.status === rec.status && Date.parse(rec.ran_at) - Date.parse(prev.ran_at) < 15 * MIN) return
  }
  const { error } = await supabase.from('cpbl_live_runs').insert(rec)
  if (error) console.error('[cpbl-live] 寫入執行紀錄失敗：', error.message)
}

/**
 * 執行一輪。opts：{ now, trigger: 'cron'|'manual', dryRun, fetchBox（測試用）, delayMs, concurrency }
 * 回傳 { status, message, due, processed, finished, errors, credits, remaining, ... }。
 *   status：ok／idle／disabled／paused／capped／low_credits／locked／blocked／error／dry
 * 手動執行（manual）不看總開關（方便關著的時候試一輪），其他安全閥一律照常。
 */
export async function runLiveTick(supabase, opts = {}) {
  const now = opts.now || new Date()
  const trigger = opts.trigger || 'cron'
  const t0 = Date.now()
  const out = (status, message, extra = {}) => ({ status, message, due: 0, processed: 0, finished: 0, errors: 0, credits: 0, remaining: null, ...extra })
  const log = (res, detail) => logRun(supabase, { ran_at: now.toISOString(), trigger, status: res.status, message: res.message, due: res.due, processed: res.processed, finished: res.finished, errors: res.errors, credits: res.credits, remaining: res.remaining, duration_ms: Date.now() - t0, detail: detail || null }).then(() => res)

  const cfg = await loadConfig(supabase)
  if (!cfg.enabled && trigger !== 'manual') return out('disabled', '即時同步關閉中')
  const blockedUntil = await getBlockedUntil(supabase)
  if (blockedUntil && blockedUntil > now) return log(out('paused', `官網擋住中，暫停到 ${blockedUntil.toISOString()}`, { blockedUntil: blockedUntil.toISOString() }))

  const plans = await planNow(supabase, cfg, now)
  const due = plans.filter((p) => p.due)
  if (!due.length) return out('idle', '現在沒有到期的比賽')
  const todo = due.slice(0, cfg.max_games_per_run)

  // 額度保護：先估這一輪會扣多少（一個 token 10 ＋ 每場 10），超過本月上限、或帳戶剩餘已低於下限就不抓
  const usage = await loadUsage(supabase, now)
  const estimate = 10 + 10 * todo.length
  if (cfg.monthly_credit_cap > 0 && usage.monthCredits + estimate > cfg.monthly_credit_cap) {
    return log(out('capped', `本月已用 ${usage.monthCredits.toLocaleString()} credits，再抓這一輪（約 ${estimate}）會超過上限 ${cfg.monthly_credit_cap.toLocaleString()}`, { due: due.length, remaining: usage.lastRemaining }))
  }
  if (usage.lastRemaining !== null && usage.lastRemaining - estimate < cfg.min_remaining_credits) {
    return log(out('low_credits', `Scrape.do 剩餘約 ${usage.lastRemaining.toLocaleString()} credits，低於下限 ${cfg.min_remaining_credits.toLocaleString()}，已停止`, { due: due.length, remaining: usage.lastRemaining }))
  }

  if (opts.dryRun) return out('dry', `會抓 ${todo.length} 場`, { due: due.length, games: todo.map((p) => ({ key: p.key, phase: p.phase })), estimate })

  if (!(await claimLock(supabase, now))) return out('locked', '上一輪還在執行')
  const u0 = getScrapeDoUsage()
  try {
    const r = await ingestGames(supabase, todo.map((p) => p.game), { now, maxGames: cfg.max_games_per_run, delayMs: opts.delayMs ?? 3000, concurrency: opts.concurrency ?? 3, ...(opts.fetchBox ? { fetchBox: opts.fetchBox } : {}) })
    const u1 = getScrapeDoUsage()
    const credits = Math.max(0, u1.credits - u0.credits)
    const remaining = u1.calls > u0.calls ? u1.remaining : null
    const base = { due: due.length, processed: r.processed.length, finished: r.finished.length, errors: r.errors.length, credits, remaining }
    const detail = { games: todo.map((p) => ({ key: p.key, phase: p.phase })), processed: r.processed, finished: r.finished, errors: r.errors, skipped: r.skipped }
    if (cfg.sync_lineup) detail.lineup = await syncLineupsFor(supabase, todo.filter((p) => r.processed.includes(p.key)), plans, now)
    // 持有球員的亮眼表現（三振 7 次／全壘打）→ 通知持有人；失敗不影響抓取
    try { detail.highlights = await notifyHighlights(supabase, todo.filter((p) => r.processed.includes(p.key)).map((p) => p.game), now) } catch (e) { detail.highlights = { error: String(e?.message || e) } }
    const lineupChanged = (detail.lineup || []).filter((x) => x.changed).length
    if (r.blocked) return await log(out('blocked', `被官網擋住，已暫停到 ${r.blocked.until}（${friendlyError(new Error(r.blocked.reason), '來源被擋', true)}）`, base), detail)
    return await log(out(r.errors.length && !r.processed.length ? 'error' : 'ok', `抓了 ${r.processed.length} 場${r.errors.length ? `，${r.errors.length} 場失敗` : ''}${lineupChanged ? `，登錄 ${lineupChanged} 隊先發打序` : ''}`, base), detail)
  } catch (e) {
    console.error('[cpbl-live] 一輪失敗：', e)
    return log(out('error', friendlyError(e, '抓取失敗', true), { due: due.length }))
  } finally {
    await releaseLock(supabase, now).catch(() => {})
  }
}

// 打序同步：賽前 40 分鐘起到開賽後 10 分鐘（先發名單開賽後就固定了），用剛存進資料庫的 box 資料，不另外打官網。失敗不影響抓取本身。
const LINEUP_GRACE_MIN = 10
async function syncLineupsFor(supabase, picked, plans, now) {
  const out = []
  const cands = picked.filter((p) => ['pre', 'live', 'stalled'].includes(p.phase) && ['A', 'G'].includes(p.game.kindCode) && now.getTime() <= p.game.start.getTime() + LINEUP_GRACE_MIN * MIN)
  if (!cands.length) return out
  // 這隊這天的所有一軍場次（雙重賽、舊資料歸屬判斷用）
  const teamGames = new Map()
  for (const p of plans) {
    if (!['A', 'G'].includes(p.game.kindCode) || p.game.date !== cands[0].game.date) continue
    for (const t of [p.game.away, p.game.home]) teamGames.set(t, [...(teamGames.get(t) || []), p.game.gameNo].sort((a, b) => a - b))
  }
  for (const p of cands) {
    try {
      const { data: row, error } = await supabase.from('cpbl_game_boxscores').select('data').eq('season', p.game.season).eq('kind_code', p.game.kindCode).eq('game_no', p.game.gameNo).maybeSingle()
      if (error) throw error
      if (!row?.data) continue
      const tg = new Map()
      for (const [t, list] of teamGames) tg.set(t, plans.filter((q) => q.game.date === p.game.date && ['A', 'G'].includes(q.game.kindCode) && (q.game.away === t || q.game.home === t)).map((q) => q.game.gameNo).sort((a, b) => a - b))
      for (const r of await syncGameLineups(supabase, { date: p.game.date, gameNo: p.game.gameNo, data: row.data, teamGames: tg, now })) out.push({ key: p.key, ...r })
    } catch (e) {
      out.push({ key: p.key, status: 'error', note: String(e?.message || e).slice(0, 200), changed: false })
    }
  }
  return out
}

// ── 給後台的狀態 ───────────────────────────────────────────────────────
export async function buildStatus(supabase, now = new Date()) {
  const cfg = await loadConfig(supabase)
  const [plans, usage, blockedUntil] = await Promise.all([planNow(supabase, cfg, now), loadUsage(supabase, now), getBlockedUntil(supabase)])
  const { data: runs, error } = await supabase.from('cpbl_live_runs').select('*').order('ran_at', { ascending: false }).limit(60)
  if (error) throw error
  const lastRun = runs?.[0] || null
  // 各場的先發打序同步結果（資料表還沒建時略過）
  const dates = [...new Set(plans.map((p) => p.game.date))]
  let lineupBy = new Map()
  if (dates.length) {
    const { data: lo, error: le } = await supabase.from('starting_lineup_official').select('game_date, game_no, team, status, note, seen_at').in('game_date', dates)
    if (!le) for (const r of lo || []) lineupBy.set(`${String(r.game_date).slice(0, 10)}|${r.game_no}`, [...(lineupBy.get(`${String(r.game_date).slice(0, 10)}|${r.game_no}`) || []), { team: r.team, status: r.status, note: r.note }])
  }
  const lastOk = (runs || []).find((r) => r.status === 'ok')
  return {
    config: cfg,
    now: now.toISOString(),
    blocked: blockedUntil && blockedUntil > now ? { until: blockedUntil.toISOString() } : null,
    games: plans.filter((p) => !['skip'].includes(p.phase)).map((p) => ({
      key: p.key, season: p.game.season, kindCode: p.game.kindCode, gameNo: p.game.gameNo, away: p.game.away, home: p.game.home,
      start: p.game.start?.toISOString() || null, phase: p.phase, note: p.note || null, lineup: lineupBy.get(`${p.game.date}|${p.game.gameNo}`) || [], due: p.due, intervalMin: p.intervalMin ?? null, nextAt: p.nextAt || null,
      finished: !!p.row?.finished, fetchedAt: p.row?.fetched_at || null, fetchCount: p.row?.fetch_count || 0, statusText: p.row?.status_text || null, lastError: p.row?.last_error && !p.row?.finished ? p.row.last_error : null,
    })),
    usage,
    lastRun,
    lastOkAt: lastOk?.ran_at || null,
    runs: runs || [],
  }
}
