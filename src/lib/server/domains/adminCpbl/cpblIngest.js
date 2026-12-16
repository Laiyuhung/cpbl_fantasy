import 'server-only'
import { taiwanDateOfMs } from '../../../shared/taiwanDate.js'
// 把中職官網的比賽數據「抓進資料庫」。玩家只讀資料庫（cpbl_game_boxscores），不會直接打官網。
//
//   ingestToday      每 5 分鐘由排程呼叫：今天、已過開賽時間、資料庫顯示還沒結束（或還沒抓過）的比賽，一場一場抓進來
//   ingestBackfill   補歷史：已經打完但資料庫還沒有的比賽，慢慢補（只在手動執行腳本時用）
//
// 為什麼這麼慢、這麼保守：官網的 CDN 會擋太頻繁的來源（約一分鐘幾十個請求就會被轉回首頁，之後內頁全部打不開，要等一段時間）。
//   · 一次只抓一場，場與場之間隔 delayMs；一次最多 maxGames 場
//   · 被擋（轉回首頁／token／403／429／503）就立刻停手，並在 cpbl_scrape_state 記下 blocked_until，期間之後的排程直接跳過
//   · 單場「官網還沒有」（找不到這場比賽）只記錄在那一列的 last_error，繼續下一場，下次排程再試
//   · 比賽結束（官網 GameStatus＝3）存下來後就不再抓
//
// 這個檔案不使用 '@/' 別名，所以 Next.js 的 API 路由和 node 腳本（scripts/cpbl-ingest.mjs）都能直接用。
import { fetchCpblBox, fetchCpblBoxes, usingScrapeDo } from './cpblLive.js'
import { trackScrapeDo } from './scrapeDoUsage.js'
import { tableForDate, tableForYear, tablesForRange, kindCodeOf } from '../../../shared/cpblScheduleTables.js'
import { friendlyError } from '../../../shared/apiError.js'

export const DEFAULTS = {
  delayMs: 5000,       // 場與場之間的間隔
  maxGames: 15,        // 一次排程最多抓幾場
  blockMinutes: 60,    // 被擋之後暫停多久
  maxAgeHours: 8,      // 開賽超過幾小時還沒結束就不再抓（避免取消／保留的比賽永遠重試）
  concurrency: 3,      // 透過 Scrape.do 時，各場資料請求同時送出的上限（Scrape.do 免費版同時最多 5 個）
  budgetMs: 45_000,    // 一場一場抓時的時間預算：超過就不再開始新的一場（呼叫端排程 pg_net 只等 60 秒，斷線後 Workers 會中止這個請求）
}
const STATE_KEY = 'box'
const BOXES = 'cpbl_game_boxscores'
const SCHEDULE_COLS = 'date, game_no, time, is_postponed, major_game, stage, away_team_score, home_team_score'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export const twDate = taiwanDateOfMs
export const keyOf = (season, kind, no) => `${season}-${kind}-${no}`
const isBlockError = (e) => /轉回首頁|驗證 token|來源被擋|HTTP (403|429|503)|Scrape\.do 拒絕請求|Scrape\.do 速率/.test(String(e?.message || e))
const isNotFound = (e) => /找不到這場比賽/.test(String(e?.message || e))

// ── 斷路器 ─────────────────────────────────────────────
export async function getBlockedUntil(supabase) {
  const { data, error } = await supabase.from('cpbl_scrape_state').select('blocked_until').eq('key', STATE_KEY).maybeSingle()
  if (error) throw error
  return data?.blocked_until ? new Date(data.blocked_until) : null
}
async function setBlocked(supabase, until, message) {
  const { error } = await supabase.from('cpbl_scrape_state').upsert({ key: STATE_KEY, blocked_until: until.toISOString(), last_error: String(message).slice(0, 500), updated_at: new Date().toISOString() })
  if (error) throw error
}

// ── 找出要抓的比賽 ──────────────────────────────────────
async function scheduleRows(supabase, table, build) {
  let out = [], from = 0
  for (;;) {
    const { data, error } = await build(supabase.from(table).select(SCHEDULE_COLS)).order('date', { ascending: true }).order('game_no', { ascending: true }).range(from, from + 999)
    if (error) throw error
    out = out.concat(data || [])
    if (!data || data.length < 1000) return out
    from += 1000
  }
}
const toGame = (r) => ({ season: Number(String(r.date).slice(0, 4)), kindCode: kindCodeOf(r), gameNo: r.game_no, date: r.date, start: r.time ? new Date(r.time) : null, scored: r.away_team_score !== null && r.home_team_score !== null })
const dedupe = (games) => [...new Map(games.map((g) => [keyOf(g.season, g.kindCode, g.gameNo), g])).values()]

/** 資料庫裡已結束的比賽：Set<key>。 */
async function finishedKeys(supabase, build) {
  let out = new Set(), from = 0
  for (;;) {
    const { data, error } = await build(supabase.from(BOXES).select('season, kind_code, game_no').eq('finished', true)).range(from, from + 999)
    if (error) throw error
    for (const r of data || []) out.add(keyOf(r.season, r.kind_code, r.game_no))
    if (!data || data.length < 1000) return out
    from += 1000
  }
}

/** 今天（台灣日期）、已過開賽時間、還沒結束的比賽，依開賽時間排序。 */
export async function selectTodayGames(supabase, { now = new Date(), date = twDate(now.getTime()), maxAgeHours = DEFAULTS.maxAgeHours, ignoreAge = false } = {}) {
  const rows = await scheduleRows(supabase, tableForDate(date), (q) => q.eq('date', date).eq('is_postponed', false))
  const finished = await finishedKeys(supabase, (q) => q.eq('game_date', date))
  const oldest = now.getTime() - maxAgeHours * 3600 * 1000
  return dedupe(rows.map(toGame))
    .filter((g) => g.start && g.start.getTime() <= now.getTime() && (ignoreAge || g.start.getTime() >= oldest))
    .filter((g) => !finished.has(keyOf(g.season, g.kindCode, g.gameNo)))
    .sort((a, b) => a.start - b.start || a.gameNo - b.gameNo)
}

/** 最近 sinceMs 內抓取失敗過、而且還沒結束的比賽：Set<key>（補歷史時先跳過，避免一場永遠抓不到的比賽卡住整個進度）。 */
async function recentErrorKeys(supabase, sinceMs) {
  const since = new Date(Date.now() - sinceMs).toISOString()
  const out = new Set()
  let from = 0
  for (;;) {
    const { data, error } = await supabase.from(BOXES).select('season, kind_code, game_no').eq('finished', false).gte('last_error_at', since).range(from, from + 999)
    if (error) throw error
    for (const r of data || []) out.add(keyOf(r.season, r.kind_code, r.game_no))
    if (!data || data.length < 1000) return out
    from += 1000
  }
}

/** 已經打完（賽程表有比分、不是延賽）但資料庫還沒有結束紀錄的比賽，由舊到新。最近 retryAfterHours 內失敗過的先跳過。 */
export async function selectBackfillGames(supabase, { from = '2026-01-01', to = twDate(Date.now()), retryAfterHours = 6 } = {}) {
  const games = []
  for (const table of tablesForRange(from, to)) {
    games.push(...(await scheduleRows(supabase, table, (q) => q.gte('date', from).lte('date', to).eq('is_postponed', false))).map(toGame))
  }
  const finished = await finishedKeys(supabase, (q) => q)
  const failedRecently = await recentErrorKeys(supabase, retryAfterHours * 3600 * 1000)
  return dedupe(games.filter((g) => g.scored)).filter((g) => !finished.has(keyOf(g.season, g.kindCode, g.gameNo)) && !failedRecently.has(keyOf(g.season, g.kindCode, g.gameNo))).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.gameNo - b.gameNo))
}

// ── 抓取並存進資料庫 ────────────────────────────────────
// 進度指紋：比分、局數、出局、球數、壘包有任何變動就會不一樣。連續很久都一樣＝比賽暫停或停擺（雨延、保留…），即時同步據此降低頻率
export const progressSig = (d) => { const s = d?.situation || {}; const b = s.bases || {}; return [d?.status, d?.away?.runs, d?.home?.runs, s.inning, s.half, s.outs, s.balls, s.strikes, s.pitchCount, b.first ? 1 : 0, b.second ? 1 : 0, b.third ? 1 : 0].join('|') }
export const isMissingColumn = (e) => !!e && (e.code === '42703' || e.code === 'PGRST204' || /column .*(does not exist|schema cache)/i.test(String(e.message || '')))
let progressCols = true // 資料表還沒有進度欄位（20270101 還沒執行）時自動退回舊寫法，不影響原本的抓取
async function saveOk(supabase, g, data, prev, now) {
  const sig = progressSig(data)
  const row = {
    season: g.season, kind_code: g.kindCode, game_no: g.gameNo, game_date: g.date,
    status: data.status, status_text: data.statusText, finished: !!data.finished, data,
    // finished_at＝第一次看到「已結束」的時間（賽後繼續更新時不能被往後推，賽後窗口才算得準）
    fetch_count: prev.count + 1, fetched_at: now.toISOString(), finished_at: data.finished ? (prev.finishedAt || now.toISOString()) : null,
    last_error: null, last_error_at: null,
  }
  const withProgress = { ...row, progress_sig: sig, progress_at: prev.progressSig === sig && prev.progressAt ? prev.progressAt : now.toISOString() }
  let { error } = await supabase.from(BOXES).upsert(progressCols ? withProgress : row)
  if (error && progressCols && isMissingColumn(error)) { progressCols = false; ({ error } = await supabase.from(BOXES).upsert(row)) }
  if (error) throw error
}
async function saveError(supabase, g, message, now) {
  const { error } = await supabase.from(BOXES).upsert({ season: g.season, kind_code: g.kindCode, game_no: g.gameNo, game_date: g.date, last_error: String(message).slice(0, 500), last_error_at: now.toISOString() })
  if (error) throw error
}
async function fetchCounts(supabase, games) {
  const seasons = [...new Set(games.map((g) => g.season))]
  const map = new Map()
  for (const season of seasons) {
    const q = (cols) => supabase.from(BOXES).select(cols).eq('season', season).in('game_no', games.filter((g) => g.season === season).map((g) => g.gameNo))
    let { data, error } = await q(progressCols ? 'kind_code, game_no, fetch_count, finished_at, progress_sig, progress_at' : 'kind_code, game_no, fetch_count, finished_at')
    if (error && progressCols && isMissingColumn(error)) { progressCols = false; ({ data, error } = await q('kind_code, game_no, fetch_count, finished_at')) }
    if (error) throw error
    for (const r of data || []) map.set(keyOf(season, r.kind_code, r.game_no), { count: r.fetch_count || 0, finishedAt: r.finished_at || null, progressSig: r.progress_sig || null, progressAt: r.progress_at || null })
  }
  return map
}

/**
 * 依序抓這些比賽（一次一場）。回傳 { selected, processed, finished, errors, blocked, skipped（陣列：這次沒抓的場次）}。
 * ingestToday／ingestBackfill 在斷路器暫停期間直接回傳 { paused: true, blockedUntil }，一個請求都不打。
 * opts: { now, delayMs, maxGames, blockMinutes, fetchBox（測試用，預設 fetchCpblBox）, log, meter }
 *   meter：這次請求的 Scrape.do 用量計數器（呼叫端用 trackScrapeDo 建立並負責寫入資料庫）；這個函式本身不寫用量
 */
export async function ingestGames(supabase, games, opts = {}) {
  const o = { ...DEFAULTS, now: new Date(), log: () => {}, ...opts }
  const fetchBox = opts.fetchBox || ((p) => fetchCpblBox(p, { meter: o.meter }))
  const result = { selected: games.length, processed: [], finished: [], errors: [], blocked: null, skipped: [] }
  const todo = games.slice(0, o.maxGames)
  result.skipped = games.slice(o.maxGames).map((g) => keyOf(g.season, g.kindCode, g.gameNo))
  const counts = await fetchCounts(supabase, todo)
  const t0 = Date.now()
  // 透過 Scrape.do 且一次不只一場：同一個 session、頁面只打一次、各場並行（約 10～15 秒完成，不隨場數加長）
  let batch = null
  if (!opts.fetchBox && usingScrapeDo() && todo.length > 1) {
    try {
      batch = await fetchCpblBoxes(todo.map((g) => ({ year: g.season, kindCode: g.kindCode, gameSno: g.gameNo })), { concurrency: o.concurrency, meter: o.meter })
    } catch (e) { // 整批的頁面步驟就失敗了
      const keys = todo.map((x) => keyOf(x.season, x.kindCode, x.gameNo))
      if (isBlockError(e)) {
        const until = new Date(o.now.getTime() + o.blockMinutes * 60 * 1000)
        await setBlocked(supabase, until, e.message)
        result.blocked = { until: until.toISOString(), reason: e.message }
        result.skipped.push(...keys)
        o.log(`✗ 被官網擋住，停止並暫停到 ${until.toISOString()}：${e.message}`)
        return result
      }
      for (const g of todo) await saveError(supabase, g, e.message, o.now)
      result.errors.push(...keys.map((game) => ({ game, error: friendlyError(e, '抓取失敗', true), notFound: false })))
      o.log(`✗ 整批失敗：${e.message}`)
      return result
    }
  }
  for (let i = 0; i < todo.length; i++) {
    const g = todo[i]
    const key = keyOf(g.season, g.kindCode, g.gameNo)
    if (!batch) {
      if (i > 0) await sleep(o.delayMs)
      if (i > 0 && o.budgetMs && Date.now() - t0 > o.budgetMs) { // 時間快用完了：剩下的留給下一輪，避免被平台強制中斷
        result.skipped.push(...todo.slice(i).map((x) => keyOf(x.season, x.kindCode, x.gameNo)))
        o.log(`… 時間預算用完（${o.budgetMs} ms），剩下 ${todo.length - i} 場留給下一輪`)
        break
      }
    }
    try {
      if (batch && batch[i].error) throw batch[i].error
      const data = batch ? batch[i].data : await fetchBox({ year: g.season, kindCode: g.kindCode, gameSno: g.gameNo })
      await saveOk(supabase, g, data, counts.get(key) || { count: 0, finishedAt: null, progressSig: null, progressAt: null }, o.now)
      result.processed.push(key)
      if (data.finished) result.finished.push(key)
      o.log(`✓ ${key} ${data.away.teamName} ${data.away.runs}-${data.home.runs} ${data.home.teamName}（${data.statusText}）`)
    } catch (e) {
      if (isBlockError(e)) {
        const until = new Date(o.now.getTime() + o.blockMinutes * 60 * 1000)
        await setBlocked(supabase, until, e.message)
        result.blocked = { until: until.toISOString(), reason: e.message }
        result.skipped.push(...todo.slice(i).map((x) => keyOf(x.season, x.kindCode, x.gameNo)))
        o.log(`✗ ${key} 被官網擋住，停止並暫停到 ${until.toISOString()}：${e.message}`)
        break
      }
      await saveError(supabase, g, e.message, o.now)
      result.errors.push({ game: key, error: friendlyError(e, '抓取失敗', true), notFound: isNotFound(e) })
      o.log(`✗ ${key} ${e.message}`)
    }
  }
  return result
}

// 抓取結果裡給用量紀錄看的摘要（只放數字，不放整份結果）
const usageDetail = (r) => (r ? { processed: r.processed?.length ?? 0, errors: r.errors?.length ?? 0, blocked: !!r.blocked } : null)

/** 排程入口（每 5 分鐘）：今天、已過開賽時間、資料庫顯示還沒結束的比賽。opts.usageSource：用量紀錄的來源（預設 cron_today）。 */
export async function ingestToday(supabase, opts = {}) {
  const now = opts.now || new Date()
  const blockedUntil = await getBlockedUntil(supabase)
  if (blockedUntil && blockedUntil > now) return { paused: true, blockedUntil: blockedUntil.toISOString(), selected: 0, processed: [] }
  const games = await selectTodayGames(supabase, { now, date: opts.date, maxAgeHours: opts.maxAgeHours, ignoreAge: !!opts.date })
  if (opts.dryRun) return { dryRun: true, selected: games.length, games: games.map((g) => keyOf(g.season, g.kindCode, g.gameNo)) }
  if (!games.length) return { selected: 0, processed: [], message: '現在沒有需要抓的比賽' }
  return trackScrapeDo(supabase, opts.usageSource || 'cron_today', (meter) => ingestGames(supabase, games, { ...opts, now, meter }), { now, detail: usageDetail, meter: opts.meter })
}

/** 補歷史：opts.limit 限制這次最多補幾場（預設 20），場間隔建議 ≥ 5 秒。opts.usageSource：用量紀錄的來源（預設 cron_backfill）。 */
export async function ingestBackfill(supabase, opts = {}) {
  const now = opts.now || new Date()
  const blockedUntil = await getBlockedUntil(supabase)
  if (blockedUntil && blockedUntil > now) return { paused: true, blockedUntil: blockedUntil.toISOString(), selected: 0, processed: [] }
  const games = await selectBackfillGames(supabase, { from: opts.from, to: opts.to })
  if (opts.dryRun) return { dryRun: true, selected: games.length, games: games.slice(0, opts.limit || 20).map((g) => keyOf(g.season, g.kindCode, g.gameNo)) }
  const r = await trackScrapeDo(supabase, opts.usageSource || 'cron_backfill', (meter) => ingestGames(supabase, games, { ...opts, now, maxGames: opts.limit || 20, meter }), { now, detail: usageDetail, meter: opts.meter })
  return { totalMissing: games.length, ...r }
}

// ── 手動抓取（後台按鈕）──────────────────────────────────────────────
// 一次只抓一場；為了不被官網擋：連按太快會擋下（minGapMs）、官網暫停期間預設不抓（要 force 才硬試）。
async function claimManualSlot(supabase, minGapMs, now) {
  const { data, error } = await supabase.from('cpbl_scrape_state').select('updated_at').eq('key', 'manual_last').maybeSingle()
  if (error) throw error
  if (data?.updated_at && now.getTime() - new Date(data.updated_at).getTime() < minGapMs) return false
  const { error: upErr } = await supabase.from('cpbl_scrape_state').upsert({ key: 'manual_last', updated_at: now.toISOString() })
  if (upErr) throw upErr
  return true
}

/** 賽程表裡指定的那一場（不是延賽；同編號有補賽時取日期最晚的）。找不到回 null。 */
export async function findScheduleGame(supabase, { season, kindCode, gameNo }) {
  const { data, error } = await supabase.from(tableForYear(season)).select(SCHEDULE_COLS).eq('game_no', gameNo).eq('is_postponed', false).gte('date', `${season}-01-01`).lte('date', `${season}-12-31`).order('date', { ascending: false })
  if (error) throw error
  const row = (data || []).find((r) => kindCodeOf(r) === kindCode)
  return row ? toGame(row) : null
}

/**
 * 後台的手動抓取。body：
 *   { mode: 'next' }                              補歷史佇列的下一場（沒有就找今天已開打、還沒結束的）
 *   { season, kindCode, gameNo }                  指定場次（已經抓過的會重新抓、更新資料）
 *   force: true                                   官網暫停期間仍然硬試一次（可能讓暫停延長）
 * 回傳 { status（給 HTTP 用）, outcome, message, game?, summary? }；
 *   outcome：ok／nothing／cooldown／paused／not_in_schedule／not_found／blocked／error／bad_request
 * opts.usageSource：用量紀錄的來源（後台抓取 admin_box_ingest、數據登錄 admin_cpbl_import、腳本 script；預設 admin_manual）
 */
export async function manualIngest(supabase, body = {}, opts = {}) {
  const now = opts.now || new Date()
  const out = (status, outcome, message, extra = {}) => ({ status, outcome, message, ...extra })

  let game = null
  if (body.mode !== 'next') {
    const season = Number(body.season), gameNo = Number(body.gameNo), kindCode = String(body.kindCode || '').toUpperCase()
    if (!Number.isInteger(season) || season < 2000 || season > 2100 || !/^[A-Z]$/.test(kindCode) || !Number.isInteger(gameNo) || gameNo < 1 || gameNo > 9999) {
      return out(400, 'bad_request', '賽季、賽事或場次格式不正確')
    }
    game = await findScheduleGame(supabase, { season, kindCode, gameNo })
    if (!game) return out(404, 'not_in_schedule', `賽程表沒有 ${season} ${kindCode} #${gameNo} 這一場（或這一場是延賽，延賽的數據在補賽那場）`)
  }

  if (!(await claimManualSlot(supabase, opts.minGapMs ?? 8000, now))) return out(429, 'cooldown', '剛剛才抓過，請隔幾秒再按（避免被官網擋住）')

  const blockedUntil = await getBlockedUntil(supabase)
  if (blockedUntil && blockedUntil > now && !body.force) {
    return out(409, 'paused', `官網目前把我們擋住，暫停到 ${blockedUntil.toISOString()}；硬試可能讓暫停延長`, { blockedUntil: blockedUntil.toISOString() })
  }

  if (!game) {
    game = (await selectBackfillGames(supabase, {}))[0] || (await selectTodayGames(supabase, { now }))[0]
    if (!game) return out(200, 'nothing', '沒有需要抓的比賽（歷史比賽都已寫入、今天也沒有進行中的）')
  }
  const key = keyOf(game.season, game.kindCode, game.gameNo)

  const started = Date.now()
  const viaScrapeDo = usingScrapeDo() && !opts.fetchBox
  let meter = null
  // 回報用：用什麼方式抓、耗時、Scrape.do 這次扣的 credits 與帳戶剩餘（只算這一次請求）
  const meta = () => ({ via: viaScrapeDo ? 'scrapedo' : 'direct', elapsedMs: Date.now() - started, ...(viaScrapeDo ? { scrapeDo: { credits: meter?.credits ?? 0, remaining: meter?.remaining ?? null } } : {}) })
  const r = await trackScrapeDo(supabase, opts.usageSource || 'admin_manual', (m) => {
    meter = m
    return ingestGames(supabase, [game], { now, ...(opts.fetchBox ? { fetchBox: opts.fetchBox } : {}), delayMs: 0, maxGames: 1, blockMinutes: DEFAULTS.blockMinutes, meter: m })
  }, { now, detail: { game: key }, meter: opts.meter })
  if (r.blocked) return out(502, 'blocked', `官網擋住了這次的來源，已暫停到 ${r.blocked.until}（${r.blocked.reason}）`, { game: key, blockedUntil: r.blocked.until, ...meta() })
  if (r.errors.length) return out(r.errors[0].notFound ? 404 : 502, r.errors[0].notFound ? 'not_found' : 'error', r.errors[0].error, { game: key, ...meta() })

  const { data: row } = await supabase.from(BOXES).select('data, finished, fetched_at, fetch_count').eq('season', game.season).eq('kind_code', game.kindCode).eq('game_no', game.gameNo).maybeSingle()
  const d = row?.data
  const summary = d ? { away: d.away?.teamName, awayRuns: d.away?.runs, home: d.home?.teamName, homeRuns: d.home?.runs, statusText: d.statusText, finished: !!row.finished, fetchCount: row.fetch_count } : null
  return out(200, 'ok', '已寫入資料庫', { game: key, summary, ...meta() })
}
