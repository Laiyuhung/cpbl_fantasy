import 'server-only'
// 中職「升降登錄」自動登錄：從官網 https://www.cpbl.com.tw/player/trans 抓異動、登錄進資料庫（real_life_transactions，資料庫觸發器會更新球員的真實狀態）。
//
// 抓取時機（只看一軍／季後賽／總冠軍賽等「一軍等級」的比賽，二軍不算）：
//   每場比賽開賽前 pre_minutes（預設 40）分鐘起，每 pre_interval_min（預設 5）分鐘抓一次，開賽後就不再抓。
//   多場比賽的窗口重疊時共用同一次抓取：全站只記「上一次抓取時間」，不管幾場比賽在窗口內，每 5 分鐘最多一次。
//   窗口與間隔沿用即時同步的設定（後台 /admin/cpbl-data 的賽前開始分鐘／賽前間隔），不另開一套。
//
// 官網的異動資料不在頁面裡：要先 GET 頁面拿驗證 token（同一個 session），再 POST /player/trans（Year、Month…）才會回傳表格。
// 透過 Scrape.do 時 token 暫存 45 分鐘，所以連續抓每次只要 10 credits（第一次或 token 過期要 20）。
//
// 登錄規則：只「新增」官網有、資料庫還沒有的異動（同一位球員、同一天、同一種異動算已有），不會刪除或回滾任何舊資料；
// 找不到的球員（不在球員名單）與看不懂的異動類型只記在結果裡，不登錄。
//
// 這個檔案不使用 '@/' 別名，所以 Next.js 與 node 測試腳本都能直接用。
import * as cheerio from 'cheerio'
import { scrapeDoFetch, newScrapeDoSession, getScrapeDoUsage, usingScrapeDo, CPBL_ORIGIN } from './cpblLive.js'
import { loadConfig, loadNearbyGames, loadUsage } from './cpblLiveSync.js'
import { getBlockedUntil, twDate } from './cpblIngest.js'
import { friendlyError } from '../shared/apiError.js'
import { inChunks } from './pagedQuery.js'

const MIN = 60 * 1000
const SLACK_MS = 25 * 1000
const SETTING_KEY = 'cpbl_trans_auto'
const STATE_KEY = 'trans_last'
const LOCK_KEY = 'trans_lock'
const LOCK_MS = 120 * 1000 // 比一輪最長可能的執行時間長，避免上一輪還在跑、下一輪就把鎖搶走
const TOKEN_TTL_MS = 45 * MIN
const HARD_FLOOR_CREDITS = 100 // 手動執行也不會把 Scrape.do 額度用到比這個更低

// ── 異動類型／球隊名稱（後台手動貼上登錄也用同一份）──────────────────────────
export const ACTION_MAP = {
  '新註冊': 'NEW_REGISTRATION',
  '升一軍': 'PROMOTION',
  '降二軍': 'DEMOTION',
  '註冊註銷': 'DEREGISTERED',
  '除役': 'DEREGISTERED',
}
const TEAM_VARIANTS = { '統一獅': ['統一7-ELEVEn獅', '統一7-eleven獅', '統一7-11獅'] }

export function normalizeTeam(rawTeam) {
  if (!rawTeam) return rawTeam
  for (const [canonical, variants] of Object.entries(TEAM_VARIANTS)) {
    for (const variant of variants) if (rawTeam.includes(variant)) return canonical
  }
  return rawTeam
}

export function mapAction(rawAction) {
  if (!rawAction) return null
  if (ACTION_MAP[rawAction]) return ACTION_MAP[rawAction]
  for (const [key, val] of Object.entries(ACTION_MAP)) if (rawAction.includes(key)) return val
  const upper = rawAction.toUpperCase()
  return ['NEW_REGISTRATION', 'PROMOTION', 'DEMOTION', 'DEREGISTERED'].includes(upper) ? upper : null
}

/** 2026/3/31 → 2026-03-31 */
export function parseDate(raw) {
  if (!raw) return null
  const parts = raw.replace(/\//g, '-').split('-')
  if (parts.length === 3) return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`
  return raw
}

// ── 解析官網回傳的表格 ───────────────────────────────────────────────────
/** 回傳 [{ date: 'YYYY-MM-DD', player, team, reason }]，順序與官網相同。日期欄合併儲存格（只有 3 欄）時沿用上一列的日期。 */
export function parseTransHtml(html) {
  const $ = cheerio.load(html)
  const out = []
  let lastDate = ''
  $('table tr').each((_, tr) => {
    const tds = $(tr).find('td')
    if (tds.length < 3) return // 表頭（th）或空列
    const cell = (i) => $(tds[i]).text().replace(/\s+/g, ' ').trim()
    let date, player, team, reason
    if (tds.length >= 4) { date = cell(0); player = cell(1); team = cell(2); reason = cell(3); if (date) lastDate = date } else { player = cell(0); team = cell(1); reason = cell(2) }
    if (!(date || lastDate) || !player) return
    out.push({ date: parseDate(date || lastDate), player: player.replace(/[#◎*▲＃✽]/g, '').trim(), team, reason })
  })
  return out
}

// ── 抓官網（Scrape.do）─────────────────────────────────────────────────
let auth = null // { session, token, at }
const TOKEN_RE = /name="__RequestVerificationToken"[^>]*value="([^"]+)"/
const FORM_HEADERS = (year, month) => ({ 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', Referer: `${CPBL_ORIGIN}/player/trans?year=${year}&month=${month}`, Origin: CPBL_ORIGIN })

async function openPage(year, month) {
  const session = newScrapeDoSession()
  const page = await scrapeDoFetch({ session, url: `${CPBL_ORIGIN}/player/trans?year=${year}&month=${month}` })
  if (page.status === 404 && /^\s*NOT FOUND\s*$/i.test(page.text)) throw new Error('官網回 404 NOT FOUND（來源被擋）：Scrape.do 這次用的 IP 被官網拒絕')
  if (page.status >= 400) throw new Error(`Scrape.do 取得官網頁面失敗（HTTP ${page.status}）`)
  const token = TOKEN_RE.exec(page.text)?.[1]
  if (!token) throw new Error('官網頁面格式改變：找不到驗證 token')
  auth = { session, token, at: Date.now() }
  return auth
}

async function postTrans(a, year, month) {
  const body = new URLSearchParams({ __RequestVerificationToken: a.token, Year: String(year), Month: String(month), ClubNo: '', KindCode: '', Keyword: '' }).toString()
  const res = await scrapeDoFetch({ session: a.session, url: `${CPBL_ORIGIN}/player/trans`, method: 'POST', body, headers: FORM_HEADERS(year, month) })
  if (res.status >= 400) throw new Error(`官網回應失敗（HTTP ${res.status}）`)
  if (!/<table/i.test(res.text)) throw new Error('官網回傳的不是異動表格（token 可能過期）')
  return res.text
}

/** 取得某年某月的異動表格 HTML。 */
export async function fetchTransHtml(year, month) {
  if (!usingScrapeDo()) throw new Error('還沒設定 Scrape.do（CPBL_FETCH_VIA=scrapedo 與 SCRAPE_DO_TOKEN），升降登錄自動抓取需要它')
  if (auth && Date.now() - auth.at < TOKEN_TTL_MS) {
    try { return await postTrans(auth, year, month) } catch { auth = null /* token 可能過期：重拿一次再試（多扣 10） */ }
  }
  const a = await openPage(year, month)
  return postTrans(a, year, month)
}

// ── 登錄 ─────────────────────────────────────────────────────────────
/**
 * 把官網的異動列整理成「待登錄」並（apply=true 時）登錄。回傳 { rows, inserted, existing, unmatched, unknown, warnings }
 *   rows：每一列的處理結果 { date, player, team, reason, status: 'new'|'existing'|'unmatched'|'unknown'|'inserted'|'error', note }
 * 登錄順序：日期由舊到新（同一天維持官網的相反順序，官網通常新的在上面），讓最後的狀態是最新的那一筆。
 */
export async function registerFromRows(supabase, scraped, { apply = false } = {}) {
  const rows = []
  const items = scraped.map((r, i) => ({ ...r, idx: i })).sort((a, b) => a.date.localeCompare(b.date) || b.idx - a.idx)
  const dates = [...new Set(items.map((r) => r.date))]
  const existing = new Set()
  if (dates.length) {
    const { data, error } = await supabase.from('real_life_transactions').select('player_id, transaction_date, transaction_type').in('transaction_date', dates)
    if (error) throw error
    for (const r of data || []) existing.add(`${r.player_id}|${String(r.transaction_date).slice(0, 10)}|${r.transaction_type}`)
  }
  // #231：球員名單與狀態一次整批查（原本每一列各查 1～2 次）。比對規則不變：先「名字＋球隊」，找不到再「只比名字」。
  const names = [...new Set(items.filter((r) => mapAction(r.reason)).map((r) => r.player))]
  const byNameTeam = new Map()
  const byName = new Map()
  const { data: listRows, error: listErr } = await inChunks(names, (part) => supabase.from('player_list').select('player_id, name, team').in('name', part))
  if (listErr) throw listErr
  for (const p of listRows) {
    if (!byNameTeam.has(`${p.name}|${p.team}`)) byNameTeam.set(`${p.name}|${p.team}`, p.player_id)
    if (!byName.has(p.name)) byName.set(p.name, p.player_id)
  }
  const statusOf = new Map()
  const loadStatuses = async (ids) => {
    const need = ids.filter((id) => !statusOf.has(id))
    const { data, error } = await inChunks(need, (part) => supabase.from('real_life_player_status').select('player_id, status').in('player_id', part))
    if (error) throw error
    for (const s of data) statusOf.set(s.player_id, s.status)
    for (const id of need) if (!statusOf.has(id)) statusOf.set(id, null)
  }
  if (apply) {
    const ids = new Set()
    for (const r of items) {
      const type = mapAction(r.reason)
      if (!type) continue
      const id = byNameTeam.get(`${r.player}|${normalizeTeam(r.team)}`) || byName.get(r.player)
      if (id && !existing.has(`${id}|${r.date}|${type}`)) ids.add(id)
    }
    await loadStatuses([...ids])
  }
  let inserted = 0
  for (const r of items) {
    const base = { date: r.date, player: r.player, team: r.team, reason: r.reason }
    const type = mapAction(r.reason)
    if (!type) { rows.push({ ...base, status: 'unknown', note: `不處理的異動類型「${r.reason}」` }); continue }
    const team = normalizeTeam(r.team)
    let note = ''
    let playerId = byNameTeam.get(`${r.player}|${team}`)
    if (!playerId) {
      playerId = byName.get(r.player)
      if (playerId) note = `在「${team}」找不到，改用不限球隊的結果`
    }
    if (!playerId) { rows.push({ ...base, status: 'unmatched', note: '球員名單裡沒有這位球員' }); continue }
    const key = `${playerId}|${r.date}|${type}`
    if (existing.has(key)) { rows.push({ ...base, status: 'existing', note }); continue }
    if (!apply) { rows.push({ ...base, status: 'new', note }); existing.add(key); continue }
    if (!statusOf.has(playerId)) await loadStatuses([playerId])
    const prev = statusOf.get(playerId) || 'UNREGISTERED'
    // #217：有唯一索引 (球員, 日期, 類型)；和手動匯入或另一輪同步同時寫入時，ignoreDuplicates 讓後到的那一筆安靜略過而不是寫兩次
    const { data: ins, error: insErr } = await supabase.from('real_life_transactions')
      .upsert({ player_id: playerId, transaction_date: r.date, transaction_type: type, notes: `[PREV:${prev}] ${r.player} - ${r.reason}（自動登錄）` }, { onConflict: 'player_id,transaction_date,transaction_type', ignoreDuplicates: true })
      .select('id')
    if (insErr) { rows.push({ ...base, status: 'error', note: friendlyError(insErr, undefined, true) }); continue }
    if (!ins?.length) { existing.add(key); rows.push({ ...base, status: 'existing', note }); continue }
    existing.add(key); inserted++
    statusOf.delete(playerId) // 觸發器剛改了這位球員的狀態，下一筆要重新讀
    rows.push({ ...base, status: 'inserted', note })
  }
  const count = (s) => rows.filter((r) => r.status === s).length
  return { rows, inserted, newCount: count('new'), existing: count('existing'), unmatched: count('unmatched'), unknown: count('unknown'), errors: count('error') }
}

// ── 自動抓取的時間規則 ───────────────────────────────────────────────────
/**
 * 現在該不該抓。純函式：games = [{ kindCode, start: Date }]，lastFetchMs = 上一次抓取時間（沒有就 null）。
 * 窗口：開賽前 preMinutes 分鐘（含）到開賽（不含）。多場窗口重疊時共用：只看「上一次抓取」距今是否滿 intervalMin 分鐘。
 */
export function planTrans(games, lastFetchMs, { preMinutes = 40, intervalMin = 5 } = {}, now = new Date()) {
  const t = now.getTime()
  const inWindow = games.filter((g) => g.kindCode !== 'D' && g.start && t >= g.start.getTime() - preMinutes * MIN && t < g.start.getTime())
  if (!inWindow.length) {
    const next = games.filter((g) => g.kindCode !== 'D' && g.start && g.start.getTime() - preMinutes * MIN > t).map((g) => g.start.getTime() - preMinutes * MIN).sort((a, b) => a - b)[0]
    return { inWindow: 0, due: false, reason: '現在不在任何一場開賽前的窗口內', nextWindowAt: next ? new Date(next).toISOString() : null }
  }
  const nextMs = lastFetchMs ? lastFetchMs + intervalMin * MIN : 0
  const due = t >= nextMs - SLACK_MS
  return { inWindow: inWindow.length, due, reason: due ? '到期' : `距離上次抓取不到 ${intervalMin} 分鐘`, nextAt: new Date(Math.max(nextMs, t)).toISOString() }
}

// ── 開關／狀態 ───────────────────────────────────────────────────────────
export async function isTransAutoEnabled(supabase) {
  const { data, error } = await supabase.from('system_settings').select('value_bool').eq('key', SETTING_KEY).maybeSingle()
  return !error && data?.value_bool === true
}
export async function setTransAutoEnabled(supabase, enabled) {
  const { error } = await supabase.from('system_settings').upsert({ key: SETTING_KEY, value_bool: enabled, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  if (error) throw error
}
async function getLastFetchMs(supabase) {
  const { data, error } = await supabase.from('cpbl_scrape_state').select('updated_at').eq('key', STATE_KEY).maybeSingle()
  if (error) throw error
  return data?.updated_at ? Date.parse(data.updated_at) : null
}
async function setLastFetch(supabase, at, lastError = null) {
  await supabase.from('cpbl_scrape_state').upsert({ key: STATE_KEY, updated_at: at.toISOString(), last_error: lastError ? String(lastError).slice(0, 500) : null }, { onConflict: 'key' })
}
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

/** 要抓哪一年哪一個月：台灣時間今天所在的月份；每月 1～2 日連上個月一起看（月底最後一天的異動可能晚幾天才出現）。 */
export function monthsToFetch(now = new Date()) {
  const d = twDate(now.getTime())
  const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)), day = Number(d.slice(8, 10))
  const list = [{ year: y, month: m }]
  if (day <= 2) list.unshift(m === 1 ? { year: y - 1, month: 12 } : { year: y, month: m - 1 })
  return list
}

async function logRun(supabase, rec) {
  const { error } = await supabase.from('cpbl_live_runs').insert(rec)
  if (error) console.error('[cpbl-trans] 寫入執行紀錄失敗：', error.message)
}

/**
 * 執行一輪。opts：{ now, budgetMs（時間預算，毫秒；用完就不再抓下一個月份）, trigger: 'cron'|'manual', apply（預設 true）, force（手動：忽略開關與時間窗口）, fetchHtml（測試用）}
 * 回傳 { status, message, ... }：ok／idle／disabled／paused／capped／low_credits／locked／error／dry
 */
export async function runTransTick(supabase, opts = {}) {
  const now = opts.now || new Date()
  const trigger = opts.trigger || 'cron'
  const apply = opts.apply !== false
  const t0 = Date.now()
  const out = (status, message, extra = {}) => ({ status, message, kind: 'trans', ...extra })
  const finish = async (res, detail) => {
    await logRun(supabase, { ran_at: now.toISOString(), trigger, status: res.status === 'dry' ? 'ok' : res.status, message: `升降登錄：${res.message}`, due: 1, processed: res.fetched ? 1 : 0, finished: res.inserted || 0, errors: res.status === 'error' ? 1 : 0, credits: res.credits || 0, remaining: res.remaining ?? null, duration_ms: Date.now() - t0, detail: { kind: 'trans', apply, ...detail } })
    return res
  }

  if (!opts.force) {
    if (!(await isTransAutoEnabled(supabase))) return out('disabled', '升降登錄自動抓取關閉中')
    const cfg = await loadConfig(supabase)
    const { games } = await loadNearbyGames(supabase, now)
    const last = await getLastFetchMs(supabase)
    const plan = planTrans(games, last, { preMinutes: cfg.pre_minutes, intervalMin: cfg.pre_interval_min }, now)
    if (!plan.due) return out('idle', plan.reason, plan)
  }
  const cfg = await loadConfig(supabase)
  const blockedUntil = await getBlockedUntil(supabase)
  if (blockedUntil && blockedUntil > now) return finish(out('paused', `官網擋住中，暫停到 ${blockedUntil.toISOString()}`), {})

  // 額度保護（和即時同步同一份用量）：自動執行看本月上限與剩餘下限；手動執行只保留最低底線
  const usage = await loadUsage(supabase, now)
  const months = monthsToFetch(now)
  const estimate = 10 * (months.length + 1)
  if (trigger !== 'manual') {
    if (cfg.monthly_credit_cap > 0 && usage.monthCredits + estimate > cfg.monthly_credit_cap) return finish(out('capped', `本月已用 ${usage.monthCredits.toLocaleString()} credits，再抓會超過上限 ${cfg.monthly_credit_cap.toLocaleString()}`, { remaining: usage.lastRemaining }), {})
    if (usage.lastRemaining !== null && usage.lastRemaining - estimate < cfg.min_remaining_credits) return finish(out('low_credits', `Scrape.do 剩餘約 ${usage.lastRemaining.toLocaleString()} credits，低於下限 ${cfg.min_remaining_credits.toLocaleString()}，已停止`, { remaining: usage.lastRemaining }), {})
  } else if (usage.lastRemaining !== null && usage.lastRemaining - estimate < HARD_FLOOR_CREDITS) {
    return finish(out('low_credits', `Scrape.do 剩餘約 ${usage.lastRemaining.toLocaleString()} credits，再抓一次（約 ${estimate}）會低於最低底線 ${HARD_FLOOR_CREDITS}，已停止`, { remaining: usage.lastRemaining }), {})
  }

  if (!(await claimLock(supabase, now))) return out('locked', '上一輪還在執行')
  const u0 = getScrapeDoUsage()
  try {
    let scraped = []
    const budgetMs = opts.budgetMs || 0
    let skippedMonths = 0
    for (let i = 0; i < months.length; i++) {
      const { year, month } = months[i]
      // #232：有時間預算時，用完就不再開始下一個月份（已抓到的照常登錄，剩下的留給下一輪）
      if (i > 0 && budgetMs && Date.now() - t0 > budgetMs) { skippedMonths = months.length - i; break }
      const html = opts.fetchHtml ? await opts.fetchHtml(year, month) : await fetchTransHtml(year, month)
      scraped = scraped.concat(parseTransHtml(html))
    }
    const u1 = getScrapeDoUsage()
    const credits = Math.max(0, u1.credits - u0.credits)
    const remaining = u1.calls > u0.calls ? u1.remaining : null
    await setLastFetch(supabase, now)
    const reg = await registerFromRows(supabase, scraped, { apply })
    const parts = [`官網 ${scraped.length} 筆`, ...(skippedMonths ? [`時間預算用完，${skippedMonths} 個月份留到下一輪`] : []), `${apply ? '新登錄' : '會新登錄'} ${apply ? reg.inserted : reg.newCount}`, `已有 ${reg.existing}`]
    if (reg.unmatched) parts.push(`找不到球員 ${reg.unmatched}`)
    if (reg.errors) parts.push(`失敗 ${reg.errors}`)
    const res = out(reg.errors && !reg.inserted ? 'error' : apply ? 'ok' : 'dry', parts.join('，'), { fetched: true, scraped: scraped.length, inserted: reg.inserted, newCount: reg.newCount, existing: reg.existing, unmatched: reg.unmatched, unknown: reg.unknown, errors: reg.errors, credits, remaining, rows: reg.rows })
    // 紀錄裡不放整張表，只放「有動作」或「有問題」的列
    return finish(res, { months, rows: reg.rows.filter((r) => ['inserted', 'new', 'unmatched', 'error'].includes(r.status)).slice(0, 60) })
  } catch (e) {
    console.error('[cpbl-trans] 一輪失敗：', e)
    auth = null
    await setLastFetch(supabase, now, friendlyError(e, '抓取失敗', true)).catch(() => {})
    return finish(out('error', friendlyError(e, '抓取失敗', true)), {})
  } finally {
    await releaseLock(supabase, now).catch(() => {})
  }
}

/** 給後台看的狀態：開關、上次抓取、接下來的窗口、最近幾次結果。 */
export async function buildTransStatus(supabase, now = new Date()) {
  const [enabled, cfg, last, { games }] = await Promise.all([isTransAutoEnabled(supabase), loadConfig(supabase), getLastFetchMs(supabase), loadNearbyGames(supabase, now)])
  const plan = planTrans(games, last, { preMinutes: cfg.pre_minutes, intervalMin: cfg.pre_interval_min }, now)
  const { data: runs } = await supabase.from('cpbl_live_runs').select('ran_at, trigger, status, message, credits, remaining, detail').like('message', '升降登錄：%').order('ran_at', { ascending: false }).limit(15)
  const usage = await loadUsage(supabase, now)
  return { enabled, preMinutes: cfg.pre_minutes, intervalMin: cfg.pre_interval_min, lastFetchAt: last ? new Date(last).toISOString() : null, plan, runs: runs || [], remaining: usage.lastRemaining, usingScrapeDo: usingScrapeDo() }
}
