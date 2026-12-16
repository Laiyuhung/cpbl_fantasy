import 'server-only'
// 中華職棒官網 box 頁（https://www.cpbl.com.tw/box?year=2026&kindCode=A&gameSno=308）的即時數據。
//   頁面本身只有 Vue 模板，數據是頁面載入後向 /box/getlive 送 POST 取得的（要帶頁面表單裡的防偽 token 與 cookie）。
//   這裡做同樣的事：先 GET 頁面拿 cookie 與 token，再 POST /box/getlive，把回傳的欄位整理成固定格式。
//   · 球隊側：visitingHomeType 1＝客隊、2＝主隊
//   · CPBL 的欄位名稱容易誤會：打者的 HitCnt 是「打數」、HittingCnt 才是「安打」（投手的 HittingCnt 是被安打）
//   · 同一場在官網更新前後都能抓；為了不一直打官網，同一場短時間內共用結果（LIVE_TTL_MS）

const ORIGIN = 'https://www.cpbl.com.tw'
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'
const LIVE_TTL_MS = 10_000
const FINISHED_TTL_MS = 10 * 60_000 // 比賽結束後數據不會再變
const FETCH_TIMEOUT_MS = 15_000

// 比賽狀態：官網的 GameStatus（3＝比賽結束），其餘直接帶官網的中文狀態字串
const STATUS_FINISHED = 3

const cache = new Map() // key → { at, ttl, data }
const inflight = new Map() // key → Promise（同一場同時多個請求只打一次官網）

const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v) || 0)
const parseJson = (s, fallback) => { try { return s ? JSON.parse(s) : fallback } catch { return fallback } }
const inningsText = (full, div3) => `${num(full)}.${num(div3)}` // 6 又 2/3 局 → "6.2"（與球速資料慣例相同）

async function timedFetch(url, init = {}) {
  const ctrl = new AbortController()
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
  try { return await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store' }) } finally { clearTimeout(t) }
}

// 守位直接用官網的英文代碼（P、C、1B、2B、3B、SS、LF、CF、RF、DH）。DH 且名稱空白＝代打（PH）或代跑（PR，由換人紀錄判斷）；其餘沒見過的代碼（例如代跑）原樣帶出
const PINCH_HITTER = 'PH'
const PINCH_RUNNER = 'PR'
const bare = (s) => String(s || '').replace(/^[*◎#]+/, '').trim() // 官網在球員名前加的符號（*＝替補、◎、#）

// 換人紀錄（LiveLogJson 的 IsChangePlayer 列）裡有「更換代打：A=>B」「更換代跑：A=>B」：用它分辨代打（PH）與代跑（PR）。
// 代打／代跑的球員一定在當時進攻的那一隊，所以用該列的 VisitingHomeType 對應球隊。
function pinchRoles(log) {
  const out = new Map()
  for (const l of log) {
    if (l.IsChangePlayer !== '1') continue
    for (const m of String(l.Content || '').matchAll(/更換(代打|代跑)：([^=]*)=>([^。\n]+)/g)) out.set(`${l.VisitingHomeType}|${bare(m[3])}`, m[1] === '代跑' ? PINCH_RUNNER : PINCH_HITTER)
  }
  return out
}
const eventKey = (r) => `${r.MainEventNoS || ''}${r.SubEventNoS || ''}`

// 官網 FirstSnoJson 是整場的「棒次 × 守位」異動紀錄：每列＝某位球員在某個棒次、某個守位的一段時間（Lineup 0 是有指定打擊時的投手）。
// 整理成每位球員：棒次、依序的守位（換防／代打都會多一段）、是否先發、出場順序。
function buildLineups(firstSnos, pinch = new Map()) {
  const rows = [...firstSnos].sort((a, b) => eventKey(a).localeCompare(eventKey(b)))
  const by = new Map()
  for (const r of rows) {
    const label = r.DefendStationCode === 'DH' && !r.CodeName ? (pinch.get(`${r.VisitingHomeType}|${bare(r.CHName)}`) || PINCH_HITTER) : r.DefendStationCode
    const o = by.get(r.Acnt) || { slot: null, positions: [], starter: false, order: by.size }
    if (r.Lineup > 0 && o.slot === null) o.slot = Number(r.Lineup)
    if (o.positions[o.positions.length - 1] !== label) o.positions.push(label)
    if (!r.MainEventNoS || /^0+$/.test(r.MainEventNoS)) o.starter = true
    by.set(r.Acnt, o)
  }
  return by
}

// 逐打席：LiveLogJson 每一列是「一球」，同一個打席的每一球都帶著同一個打席結果（BattingActionName，例如「中飛」「一安」「三振」）。
// 同一位打者、同一局、連續的列＝一個打席（換人列和沒有結果的列不算）。回傳 acnt → [打席…]（依先後）。
// 每個打席：
//   inning／half     局數與上下半（top＝上半、bottom＝下半）
//   result           打席結果（官網文字）
//   outsBefore       打席開始時的出局數（OutCnt）
//   outsAfter        打席結束後的出局數（文字最後的「N人出局」；沒有出局就等於 outsBefore）
//   bases            打席開始時壘上有人（first／second／third），runners 是官網給的跑者代碼（棒次）
//   rbi              打點（文字裡的「N分打點」；沒有就是 0）
//   runsScored       這個打席得分的總人數（文字裡的「回本壘得分」次數，含失誤得分）
//   pitcher／pitchCount／text  面對的投手、球數、最後一球的完整轉播文字
const bool = (v) => !!String(v ?? '').trim()
function buildAtBats(log) {
  const out = new Map()
  let prev = null
  let cur = null
  for (const l of log) {
    if (l.IsChangePlayer === '1' || !l.BattingActionName || !l.HitterAcnt) continue
    const key = `${l.InningSeq}|${l.VisitingHomeType}|${l.HitterAcnt}`
    if (key !== prev) {
      cur = {
        inning: Number(l.InningSeq), half: l.VisitingHomeType === '1' ? 'top' : 'bottom', result: l.BattingActionName,
        outsBefore: num(l.OutCnt), outsAfter: num(l.OutCnt),
        bases: { first: bool(l.FirstBase), second: bool(l.SecondBase), third: bool(l.ThirdBase) },
        runners: { first: l.FirstBase || null, second: l.SecondBase || null, third: l.ThirdBase || null },
        rbi: 0, runsScored: 0, pitcher: l.PitcherName || null, pitchCount: 0, text: '',
      }
      const list = out.get(l.HitterAcnt) || []
      list.push(cur)
      out.set(l.HitterAcnt, list)
      prev = key
    }
    cur.pitchCount += 1
    const text = String(l.Content || '').trim()
    if (text) cur.text = text
    const outs = [...text.matchAll(/(\d)人出局/g)]
    if (outs.length) cur.outsAfter = Number(outs[outs.length - 1][1])
    const rbi = /(\d+)分打點/.exec(text)
    if (rbi) cur.rbi = Number(rbi[1])
    cur.runsScored += (text.match(/得分/g) || []).length
  }
  return out
}

const normalizeBatter = (b, lineup, atBats) => ({
  atBats: atBats || [], // 每個打席（見 buildAtBats）
  battingOrder: lineup?.slot ?? null, // 棒次（1–9）；沒有紀錄時為 null
  positions: lineup?.positions || [], // 例：['RF','CF']＝先守右外野、後來換守中外野；['PH','LF']＝先代打、再守左外野
  starter: lineup ? lineup.starter : b.RoleType === '先發',
  appearance: lineup?.order ?? null, // 該隊內的上場先後（先發在前）
  playerCode: b.HitterAcnt, name: b.HitterName, uniformNo: b.HitterUniformNo,
  visitingHomeType: Number(b.VisitingHomeType), role: b.RoleType, // 先發／非先發
  plate_appearances: num(b.PlateAppearances), at_bats: num(b.HitCnt), runs: num(b.ScoreCnt), hits: num(b.HittingCnt), rbis: num(b.RunBattedINCnt),
  singles: num(b.OneBaseHitCnt), doubles: num(b.TwoBaseHitCnt), triples: num(b.ThreeBaseHitCnt), home_runs: num(b.HomeRunCnt),
  total_bases: num(b.TotalBases), walks: num(b.BasesONBallsCnt), ibb: num(b.IntentionalBasesONBallsCnt), hbp: num(b.HitBYPitchCnt),
  strikeouts: num(b.StrikeOutCnt), sacrifice_bunts: num(b.SacrificeHitCnt), sacrifice_flies: num(b.SacrificeFlyCnt),
  double_plays: num(b.DoublePlayBatCnt), stolen_bases: num(b.StealBaseOKCnt), caught_stealing: num(b.StealBaseFailCnt), errors: num(b.ErrorCnt),
  season_avg: num(b.TotalHitCnt) ? Number((num(b.TotalHittingCnt) / num(b.TotalHitCnt)).toFixed(3)) : null,
  is_mvp: b.IsMvp === '1',
})

const normalizePitcher = (p, order) => ({
  order, // 該隊的出賽順序（1＝先發投手）
  playerCode: p.PitcherAcnt, name: p.PitcherName, uniformNo: p.PitcherUniformNo,
  visitingHomeType: Number(p.VisitingHomeType), role: p.RoleType === '先發' ? 'SP' : 'RP', // SP 先發、RP 中繼／終結（官網的「最後一任」只是最後一位投手，不一定是救援成功）
  innings_pitched: inningsText(p.InningPitchedCnt, p.InningPitchedDiv3Cnt),
  outs: num(p.InningPitchedCnt) * 3 + num(p.InningPitchedDiv3Cnt),
  batters_faced: num(p.PlateAppearances), pitches_thrown: num(p.PitchCnt), strikes_thrown: num(p.StrikeCnt),
  hits_allowed: num(p.HittingCnt), home_runs_allowed: num(p.HomeRunCnt), walks: num(p.BasesONBallsCnt), ibb: num(p.IntentionalBasesONBallsCnt),
  hbp: num(p.HitBYPitchCnt), strikeouts: num(p.StrikeOutCnt), wild_pitches: num(p.WildPitchCnt), balks: num(p.BalkCnt),
  runs_allowed: num(p.RunCnt), earned_runs: num(p.EarnedRunCnt), errors: num(p.ErrorCnt),
  decision: p.GameResult === '勝' ? 'W' : p.GameResult === '敗' ? 'L' : null, // W 勝投、L 敗投
  save: p.IsSaveOK === '1', save_fail: p.IsSaveFail === '1', hold: num(p.ReliefPointCnt) > 0, hold_points: num(p.ReliefPointCnt),
  complete_game: p.IsCompleteGame === '1', shutout: p.IsShoutOut === '1',
  max_speed: num(p.GameHigherSpeedPitch) || null,
  is_mvp: p.IsMvp === '1',
})

function normalize(raw, { year, kindCode, gameSno }) {
  const detail = parseJson(raw.CurtGameDetailJson, {})
  const games = parseJson(raw.GameDetailJson, [])
  const score = parseJson(raw.ScoreboardJson, [])
  const log = parseJson(raw.LiveLogJson, [])
  const batters = parseJson(raw.BattingJson, [])
  const pitchers = parseJson(raw.PitchingJson, [])
  const lineups = buildLineups(parseJson(raw.FirstSnoJson, []), pinchRoles(log))
  const atBatsBy = buildAtBats(log)

  // 逐局比分（每隊每局一列）
  const side = (t) => score.filter((r) => Number(r.VisitingHomeType) === t).sort((a, b) => num(a.InningSeq) - num(b.InningSeq))
  const lineOf = (t, code, name, total) => {
    const rows = side(t)
    return {
      visitingHomeType: t, teamCode: code, teamName: name,
      innings: rows.map((r) => (r.IsAdmit === '1' || r.ScoreCnt !== null ? num(r.ScoreCnt) : null)),
      runs: num(total), hits: rows.reduce((s, r) => s + num(r.HittingCnt), 0), errors: rows.reduce((s, r) => s + num(r.ErrorCnt), 0),
    }
  }
  const last = log[log.length - 1]
  return {
    year: Number(year), kindCode, gameSno: Number(gameSno),
    gameDate: detail.GameDate ? String(detail.GameDate).slice(0, 10) : null,
    startTime: detail.GameDateTimeS || null, endTime: detail.GameDateTimeE || null,
    field: detail.FieldAbbe || null,
    status: Number(detail.GameStatus), statusText: detail.GameStatusChi || null, finished: Number(detail.GameStatus) === STATUS_FINISHED,
    stopped: detail.IsGameStop === '1',
    away: lineOf(1, detail.VisitingTeamCode, detail.VisitingTeamName, detail.VisitingTotalScore),
    home: lineOf(2, detail.HomeTeamCode, detail.HomeTeamName, detail.HomeTotalScore),
    winningPitcher: detail.WinningPitcherName || null, losingPitcher: detail.LosePitcherName || null, savePitcher: detail.CloserPitcherName || null,
    mvp: detail.MvpCnt ? { name: detail.HitterName || detail.PitcherName || null } : null,
    // 進行中時的當下狀況（比賽結束後是最後一筆）
    situation: last ? {
      inning: num(last.InningSeq), half: last.VisitingHomeType === '1' ? 'top' : 'bottom', outs: num(last.OutCnt),
      balls: num(last.BallCnt), strikes: num(last.StrikeCnt),
      bases: { first: !!last.FirstBase, second: !!last.SecondBase, third: !!last.ThirdBase },
      batter: last.HitterName || null, pitcher: last.PitcherName || null, pitchCount: num(last.PitchCnt), text: last.Content || null,
    } : null,
    recentLog: log.slice(-15).map((l) => ({ inning: num(l.InningSeq), half: l.VisitingHomeType === '1' ? 'top' : 'bottom', batter: l.HitterName, pitcher: l.PitcherName, text: l.Content })),
    batters: batters.map((b) => normalizeBatter(b, lineups.get(b.HitterAcnt), atBatsBy.get(b.HitterAcnt))).sort((a, b) => a.visitingHomeType - b.visitingHomeType || (a.battingOrder ?? 99) - (b.battingOrder ?? 99) || (a.appearance ?? 99) - (b.appearance ?? 99)),
    // 投手依官網順序（先發→中繼→終結），每隊各自編號
    pitchers: (() => { const n = { 1: 0, 2: 0 }; return pitchers.map((p) => normalizePitcher(p, ++n[Number(p.VisitingHomeType)])) })(),
    // 同一天所有比賽的簡表（當天其他場次的比分與狀態）
    dayGames: games.map((g) => ({
      gameSno: Number(g.GameSno), kindCode: g.KindCode, field: g.FieldAbbe, status: Number(g.GameStatus), statusText: g.GameStatusChi,
      away: { teamCode: g.VisitingTeamCode, teamName: g.VisitingTeamName, runs: num(g.VisitingTotalScore) },
      home: { teamCode: g.HomeTeamCode, teamName: g.HomeTeamName, runs: num(g.HomeTotalScore) },
    })),
    fetchedAt: new Date().toISOString(),
  }
}

// 官網前面有 CDN：第一次請求會 308 轉回同一個網址並發一個 cookie（__chtcdn），帶著 cookie 再請求才會拿到頁面。
// 所以不能讓 fetch 自動跟轉址（不會帶 cookie，會一直轉），要手動處理並累積 cookie。
async function getPage(url) {
  const jar = new Map()
  for (let i = 0; i < 4; i++) {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const res = await timedFetch(url, { redirect: 'manual', headers: { 'User-Agent': UA, 'Accept-Language': 'zh-TW,zh;q=0.9', ...(cookie ? { Cookie: cookie } : {}) } })
    for (const c of res.headers.getSetCookie?.() || []) { const kv = c.split(';')[0]; const eq = kv.indexOf('='); if (eq > 0) jar.set(kv.slice(0, eq), kv.slice(eq + 1)) }
    if (res.status >= 300 && res.status < 400) {
      const next = new URL(res.headers.get('location') || url, url)
      // 被轉回首頁＝官網（CDN）拒絕這個來源（通常是 IP 被暫時限流），不是 token 的問題：直接講清楚，不要再往下找 token
      if (next.pathname === '/' && new URL(url).pathname !== '/') throw new Error('官網把這個連線轉回首頁（來源 IP 可能被暫時限流），請稍後再試或換網路')
      url = next.toString(); continue
    }
    if (!res.ok) throw new Error(`官網頁面讀取失敗（HTTP ${res.status}）`)
    return { html: await res.text(), cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') }
  }
  throw new Error('官網頁面轉址次數過多')
}

// ── 透過 Scrape.do（台灣家用 IP）取得資料 ────────────────────────────────────────────
// 官網會擋雲端機房的 IP（Vercel／Supabase／Google Cloud 實測都被 CDN 規則回 404 NOT FOUND），但放行台灣的家用 IP。
// 設定環境變數 CPBL_FETCH_VIA=scrapedo 與 SCRAPE_DO_TOKEN 後，抓取改由 Scrape.do 的台灣家用 IP 出去（每個請求扣 10 credits）：
//   · 同一個 sessionId ＝ 同一個 IP；Scrape.do 會替這個 session 保管官網發的 cookie，所以不用（也不能）自己帶 cookie：
//     它的 setCookies 參數不能跟 customHeaders 一起用，一起用會回 400（2026-11-30 實測）
//   · 流程跟直接連一樣：先 GET box 頁拿驗證 token，再用同一個 session POST /box/getlive
//   · token 不會出現在任何錯誤訊息或回傳值裡
export const usingScrapeDo = () => process.env.CPBL_FETCH_VIA === 'scrapedo' && !!process.env.SCRAPE_DO_TOKEN
// 一個請求最多等 25 秒；一場要兩個請求，加起來要在呼叫端的 60 秒內。
// 排程（資料庫 pg_net 打 /api/cron/*）等回應的上限是 60 秒（timeout_milliseconds := 60000）；
// Cloudflare Workers 本身不限制單次請求的牆鐘時間，但呼叫端一斷線，Workers 就會中止這個請求，所以實際上限仍是 60 秒。
const SCRAPE_DO_TIMEOUT_MS = 25_000

/**
 * Scrape.do 用量計數器（#117）：每次請求（一輪排程、一次後台按鈕）各自建一個，傳給下面的抓取函式，
 * 只累計「這次」打了幾個請求、扣多少 credits、帳戶剩餘。以前是模組全域變數，
 * 同一個執行個體（isolate）同時處理兩個請求時，兩邊的「前後差」會互相算到對方的用量。
 * 寫進資料庫（scrape_do_usage）由 scrapeDoUsage.js 的 trackScrapeDo 負責。
 */
export function createScrapeDoMeter() {
  return {
    calls: 0, credits: 0, remaining: null,
    add(res) {
      this.calls++
      this.credits += Number(res.headers.get('scrape.do-request-cost')) || 0
      const remaining = res.headers.get('scrape.do-remaining-credits')
      if (remaining !== null) this.remaining = Number(remaining)
    },
    snapshot() { return { calls: this.calls, credits: this.credits, remaining: this.remaining } },
  }
}

async function viaScrapeDo(session, { url, method = 'GET', body, headers, meter }) {
  const q = new URLSearchParams({ token: process.env.SCRAPE_DO_TOKEN, url, super: 'true', geoCode: 'tw', sessionId: String(session) })
  if (headers) q.set('customHeaders', 'True')
  let res
  try {
    res = await fetch(`https://api.scrape.do/?${q}`, { method, body, headers, signal: AbortSignal.timeout(SCRAPE_DO_TIMEOUT_MS), cache: 'no-store' })
  } catch (e) {
    throw new Error(`Scrape.do 連線失敗（${String(e?.cause?.code || e?.name || e?.message).slice(0, 60)}）`)
  }
  const text = await res.text()
  meter?.add(res)
  if (res.status === 401 || res.status === 403) throw new Error(`Scrape.do 拒絕請求（HTTP ${res.status}）：請檢查 SCRAPE_DO_TOKEN 與額度`)
  if (res.status === 429) throw new Error('Scrape.do 速率或並行上限（HTTP 429）')
  return { status: res.status, text }
}

const newSession = () => Math.floor(Math.random() * 900000) + 1
/** 其他頁面（例如升降登錄）也要走 Scrape.do 時用：同一個 session 同一個 IP；用量累計在 opts.meter（createScrapeDoMeter()）。 */
export const scrapeDoFetch = (opts) => viaScrapeDo(opts.session ?? newSession(), opts)
export const newScrapeDoSession = () => newSession()
export const CPBL_ORIGIN = ORIGIN
const pageUrlOf = ({ year, kindCode, gameSno }) => `${ORIGIN}/box?year=${year}&kindCode=${kindCode}&gameSno=${gameSno}`

// 步驟 1：打開（任何一場的）box 頁拿驗證 token。token 與 cookie 綁在同一個 session，不綁場次，所以同一個 session 可以給很多場共用。
async function scrapeDoToken(session, p, meter) {
  const page = await viaScrapeDo(session, { url: pageUrlOf(p), meter })
  // 官網的 CDN 規則會對被擋的來源回 404、內容 NOT FOUND（即使是 Scrape.do 的機房 IP 也一樣）
  if (page.status === 404 && /^\s*NOT FOUND\s*$/i.test(page.text)) throw new Error('官網回 404 NOT FOUND（來源被擋）：Scrape.do 這次用的 IP 被官網拒絕')
  if (page.status >= 400) throw new Error(`Scrape.do 取得官網頁面失敗（HTTP ${page.status}）`)
  const token = /name="__RequestVerificationToken"[^>]*value="([^"]+)"/.exec(page.text)?.[1]
  if (!token) throw new Error('官網頁面格式改變：找不到驗證 token')
  return token
}

// 步驟 2：用 token 要某一場的資料（POST /box/getlive）
async function scrapeDoLive(session, token, p, meter) {
  const body = new URLSearchParams({ __RequestVerificationToken: token, GameSno: String(p.gameSno), KindCode: p.kindCode, Year: String(p.year), PrevOrNext: '', PresentStatus: '' }).toString()
  const live = await viaScrapeDo(session, {
    url: `${ORIGIN}/box/getlive`, method: 'POST', body, meter,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', Referer: pageUrlOf(p), Origin: ORIGIN },
  })
  let json = null
  try { json = JSON.parse(live.text) } catch { /* 不是 JSON：官網轉去別的頁面，代表沒有這場 */ }
  if (!json) throw new Error('找不到這場比賽（年份、賽事代碼或場次不存在）')
  if (!json.Success) throw new Error('官網回應失敗（這場比賽可能還沒有資料）')
  return json
}

// 單場抓取（後台按鈕、手動抓取）共用「session＋token」：token 綁 session 不綁場次，所以暫存一段時間（實測 60 分鐘仍有效），
// 連續抓幾場只有第一場要打頁面（20 credits），之後每場只要 10。暫存在伺服器記憶體（每個執行個體各一份）。
// 暫存的 token 被官網拒絕（過期）時，丟掉重拿一次再試；整批抓取（fetchCpblBoxes）自己管 session，不用這個。
const SCRAPE_DO_TOKEN_TTL_MS = Number(process.env.SCRAPE_DO_TOKEN_TTL_MS) || 45 * 60 * 1000
let sdAuth = null // { session, token, at }
export const getScrapeDoTokenCache = () => (sdAuth ? { ageMs: Date.now() - sdAuth.at } : null)
export const clearScrapeDoTokenCache = () => { sdAuth = null }

async function fetchRawViaScrapeDo(p, meter) {
  const fresh = async () => {
    const session = newSession()
    const token = await scrapeDoToken(session, p, meter)
    sdAuth = { session, token, at: Date.now() }
    return sdAuth
  }
  if (sdAuth && Date.now() - sdAuth.at < SCRAPE_DO_TOKEN_TTL_MS) {
    const a = sdAuth
    try { return await scrapeDoLive(a.session, a.token, p, meter) } catch (e) {
      // 可能是 token／session 過期：只重試一次（會多扣 20）。不是過期而是這場本來就沒資料時，重試也一樣失敗，錯誤照常丟出
      sdAuth = null
      const b = await fresh()
      return scrapeDoLive(b.session, b.token, p, meter)
    }
  }
  const a = await fresh()
  return scrapeDoLive(a.session, a.token, p, meter)
}

async function fetchRaw({ year, kindCode, gameSno }, meter) {
  if (usingScrapeDo()) return fetchRawViaScrapeDo({ year, kindCode, gameSno }, meter)
  const pageUrl = `${ORIGIN}/box?year=${year}&kindCode=${kindCode}&gameSno=${gameSno}`
  const { html, cookie } = await getPage(pageUrl)
  const token = /name="__RequestVerificationToken"[^>]*value="([^"]+)"/.exec(html)?.[1]
  if (!token) throw new Error('官網頁面格式改變：找不到驗證 token')

  const body = new URLSearchParams({ __RequestVerificationToken: token, GameSno: String(gameSno), KindCode: kindCode, Year: String(year), PrevOrNext: '', PresentStatus: '' })
  const res = await timedFetch(`${ORIGIN}/box/getlive`, {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', Referer: pageUrl, Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
    body,
  })
  if (res.status === 302 || res.status === 404) throw new Error('找不到這場比賽（年份、賽事代碼或場次不存在）')
  if (!res.ok) throw new Error(`官網即時數據讀取失敗（HTTP ${res.status}）`)
  const json = await res.json()
  if (!json?.Success) throw new Error('官網回應失敗（這場比賽可能還沒有資料）')
  return json
}

/**
 * 直接向官網抓一場並整理成固定格式（不經快取）。給排程用：玩家不要直接呼叫這個，玩家讀資料庫（見 cpblIngest.js）。
 * 被官網擋（轉回首頁／403／429）時會丟出錯誤，呼叫端要停手，不要重試。
 * opts.meter：這次請求的 Scrape.do 用量計數器（createScrapeDoMeter()）；走 Scrape.do 時每個請求都記在這裡。
 */
export async function fetchCpblBox(p, { meter } = {}) {
  return normalize(await fetchRaw(p, meter), p)
}

/**
 * 一次抓多場。透過 Scrape.do 時：同一個 session、**頁面只打一次**拿 token，各場的資料請求再「同時」送出（最多 concurrency 個一起）。
 * 所以不管幾場，總時間都約等於「一個頁面請求＋一輪資料請求」（約 10～15 秒），不會隨場數一場一場加長，
 * credits 也從每場 20 降成「10＋每場 10」。這是為了讓一輪在呼叫端（排程 pg_net）的 60 秒逾時內做完。
 * 回傳與輸入同順序的 [{ game, data } | { game, error }]；整批的頁面步驟失敗（被擋、格式改變）時直接丟出錯誤。
 * 沒有設定 Scrape.do、或只有一場時，就一場一場照原本的方式抓。
 * @param {{year:number, kindCode:string, gameSno:number}[]} list
 */
export async function fetchCpblBoxes(list, { concurrency = 3, meter } = {}) {
  if (!usingScrapeDo() || list.length <= 1) {
    const out = []
    for (const game of list) { try { out.push({ game, data: await fetchCpblBox(game, { meter }) }) } catch (error) { out.push({ game, error }) } }
    return out
  }
  const session = newSession()
  const token = await scrapeDoToken(session, list[0], meter)
  const out = new Array(list.length)
  let next = 0
  const worker = async () => {
    while (next < list.length) {
      const i = next++
      const game = list[i]
      try { out[i] = { game, data: normalize(await scrapeDoLive(session, token, game, meter), game) } } catch (error) { out[i] = { game, error } }
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, list.length) }, worker))
  return out
}

/**
 * 取得一場比賽的即時（或已結束）數據。
 * @param {{year:number|string, kindCode:string, gameSno:number|string}} p  例：{ year: 2026, kindCode: 'A', gameSno: 308 }
 * opts.meter：同 fetchCpblBox（命中快取時不會打官網、不會記用量）
 */
export async function getCpblLiveBox(p, { meter } = {}) {
  const key = `${p.year}-${p.kindCode}-${p.gameSno}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < hit.ttl) return hit.data
  if (inflight.has(key)) return inflight.get(key)
  const job = (async () => {
    const data = await fetchCpblBox(p, { meter })
    cache.set(key, { at: Date.now(), ttl: data.finished ? FINISHED_TTL_MS : LIVE_TTL_MS, data })
    if (cache.size > 200) cache.delete(cache.keys().next().value)
    return data
  })().finally(() => inflight.delete(key))
  inflight.set(key, job)
  return job
}
