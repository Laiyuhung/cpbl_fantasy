// 把 cpbl_schedule_2026（2026）與 cpbl_schedule（2027 起）的比賽合在一起，並算出每場在官網 box 頁的網址與「能不能看」。
//   官網 box 頁：https://www.cpbl.com.tw/box?year={賽季}&kindCode={A|G|D}&gameSno={場次編號}
//   · kindCode：A＝一軍例行賽、G＝熱身賽（春訓）、D＝二軍（本專案：stage=spring_training→G、major_game=false→D、其餘→A）
//   · gameSno＝我們的 game_no（延賽的原場與補賽共用同一個編號，數據在補賽那場）
//   box 狀態（status）：
//     available  官網有這場的數據（已打完或打到一半）
//     upcoming   還沒開打：這個賽季官網已經建立，但這場的日期還沒到
//     postponed  延賽：原場次官網沒有數據（數據在補賽）
//     not_created 這個賽季官網還沒建立（例如 2027：聯盟尚未建立，點進官網只會顯示「不存在」）
//     not_stored 官網應該有這場，但還沒抓進我們的資料庫（cpbl_game_boxscores）：進行中的比賽由排程每 5 分鐘抓，歷史比賽要補抓
//   available 的意思是「資料庫裡有這場的數據」，玩家與後台都只讀資料庫，不會直接打官網。
import supabaseAdmin from '@/lib/supabaseAdmin'
import { LEGACY_TABLE, CURRENT_TABLE, kindCodeOf } from '@/lib/cpblScheduleTables'

export const KIND_LABEL = { A: '一軍', G: '熱身賽（春訓）', D: '二軍' }
export const STATUS_LABEL = { available: '可查看', upcoming: '尚未開打', postponed: '延賽', not_created: '官網尚未建立', not_stored: '尚未抓取' }
const COLS = 'uuid, date, game_no, time, away, home, stadium, is_postponed, remark, away_team_score, home_team_score, major_game, stage'

const todayTW = () => new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10)
export { kindCodeOf }
export const boxUrlOf = (season, kindCode, gameSno) => `https://www.cpbl.com.tw/box?year=${season}&kindCode=${kindCode}&gameSno=${gameSno}`

async function fetchAll(table) {
  let out = [], from = 0
  for (;;) {
    const { data, error } = await supabaseAdmin.from(table).select(COLS).order('date', { ascending: true }).order('game_no', { ascending: true }).range(from, from + 999)
    if (error) throw error
    out = out.concat(data || [])
    if (!data || data.length < 1000) return out
    from += 1000
  }
}

/** 兩張表的全部比賽（各自標上來自哪張表）。 */
export async function loadAllGames() {
  const [legacy, current] = await Promise.all([fetchAll(LEGACY_TABLE), fetchAll(CURRENT_TABLE)])
  return [...legacy.map((g) => ({ ...g, source_table: LEGACY_TABLE })), ...current.map((g) => ({ ...g, source_table: CURRENT_TABLE }))]
}

/** 資料庫裡已經抓進來的比賽：Map<'season-kind-game_no', { finished, fetched_at }>（只算真的抓成功、有 fetched_at 的）。 */
export async function loadStored() {
  const map = new Map()
  let from = 0
  for (;;) {
    const { data, error } = await supabaseAdmin.from('cpbl_game_boxscores').select('season, kind_code, game_no, finished, fetched_at').not('fetched_at', 'is', null).order('season').order('kind_code').order('game_no').range(from, from + 999)
    if (error) {
      if (error.code === '42P01' || error.code === 'PGRST205') return map // 資料表還沒建立（尚未執行 20261204）：當作都還沒抓
      throw error
    }
    for (const r of data || []) map.set(`${r.season}-${r.kind_code}-${r.game_no}`, { finished: r.finished, fetched_at: r.fetched_at })
    if (!data || data.length < 1000) return map
    from += 1000
  }
}

/** 加上 season／kindCode／boxUrl／box 狀態。官網「已建立」的賽季＝這個賽季至少有一場已經有比分。 */
export function decorateGames(rows, stored = new Map()) {
  const today = todayTW()
  const seasonOf = (g) => Number(String(g.date).slice(0, 4))
  const opened = new Set(rows.filter((g) => g.away_team_score !== null && g.home_team_score !== null).map(seasonOf))
  return rows.map((g) => {
    const season = seasonOf(g)
    const kindCode = kindCodeOf(g)
    const played = g.away_team_score !== null && g.home_team_score !== null
    let status = 'available'
    let reason = null
    if (g.is_postponed) { status = 'postponed'; reason = '這場延賽了，官網沒有這個場次的數據；數據在補賽那一場' }
    else if (!opened.has(season)) { status = 'not_created'; reason = `${season} 賽季官網還沒建立（聯盟尚未建立），所以官網目前查不到這場；開打後才會有數據` }
    else if (!played && g.date > today) { status = 'upcoming'; reason = '這場還沒開打' }
    else if (!stored.has(`${season}-${kindCode}-${g.game_no}`)) { status = 'not_stored'; reason = '這場還沒有抓進資料庫：比賽進行中由排程每 5 分鐘抓一次；歷史比賽要用 scripts/cpbl-ingest.mjs --backfill 補抓' }
    return {
      uuid: g.uuid, season, date: g.date, time: g.time, game_no: g.game_no, kindCode, kind: KIND_LABEL[kindCode],
      away: g.away, home: g.home, stadium: g.stadium, away_score: g.away_team_score, home_score: g.home_team_score,
      is_makeup: g.remark === '補賽', source_table: g.source_table,
      status, status_label: STATUS_LABEL[status], reason, stored: stored.get(`${season}-${kindCode}-${g.game_no}`) || null,
      // 官網還沒有的就不給網址：不讓人點進去只看到「不存在」
      boxUrl: status === 'available' || status === 'upcoming' || status === 'not_stored' ? boxUrlOf(season, kindCode, g.game_no) : null,
    }
  })
}

const keyOfGame = (season, kind, no) => `${season}-${kind}-${no}`
const isMissingTable = (e) => e && (e.code === '42P01' || e.code === 'PGRST205')

/**
 * 「寫入資料庫」的狀況（給後台頁面）：已經打完的比賽有幾場已存進 cpbl_game_boxscores、還剩幾場、進行中幾場、
 * 最近寫入了哪些、抓取失敗的比賽、官網斷路器（被擋住時暫停到什麼時候）。
 * all＝decorateGames 的結果（拿來知道「哪些比賽已經打完」，以賽程表有比分為準）。
 */
export async function loadIngestSummary(all) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin.from('cpbl_game_boxscores')
      .select('season, kind_code, game_no, game_date, finished, status_text, fetched_at, fetch_count, last_error, last_error_at')
      .order('season').order('kind_code').order('game_no').range(from, from + 999)
    if (error) { if (isMissingTable(error)) return { tableMissing: true, serverTime: new Date().toISOString() }; throw error }
    rows.push(...(data || []))
    if (!data || data.length < 1000) break
  }
  const { data: state, error: stErr } = await supabaseAdmin.from('cpbl_scrape_state').select('blocked_until, last_error, updated_at').eq('key', 'box').maybeSingle()
  if (stErr && !isMissingTable(stErr)) throw stErr

  const byKey = new Map(rows.map((r) => [keyOfGame(r.season, r.kind_code, r.game_no), r]))
  const played = new Map() // 已經打完的比賽（賽程表有比分、不是延賽）：key → 賽事代碼
  for (const g of all) if (g.away_score !== null && g.home_score !== null && g.status !== 'postponed') played.set(keyOfGame(g.season, g.kindCode, g.game_no), g.kindCode)

  const byKind = { A: { total: 0, done: 0 }, D: { total: 0, done: 0 }, G: { total: 0, done: 0 } }
  let finished = 0
  for (const [k, kind] of played) {
    byKind[kind].total++
    if (byKey.get(k)?.finished) { finished++; byKind[kind].done++ }
  }
  const label = (r) => `${r.season} ${KIND_LABEL[r.kind_code] || r.kind_code} #${r.game_no}`
  const written = rows.filter((r) => r.fetched_at).sort((a, b) => (a.fetched_at < b.fetched_at ? 1 : -1))
  const errors = rows.filter((r) => !r.finished && r.last_error).sort((a, b) => (a.last_error_at < b.last_error_at ? 1 : -1))
  const blockedUntil = state?.blocked_until ? new Date(state.blocked_until) : null

  return {
    tableMissing: false,
    total: played.size, finished, missing: played.size - finished, byKind,
    inProgress: rows.filter((r) => !r.finished && r.fetched_at).length,
    storedRows: rows.filter((r) => r.fetched_at).length,
    lastWriteAt: written[0]?.fetched_at || null,
    recent: written.slice(0, 6).map((r) => ({ label: label(r), date: r.game_date, finished: r.finished, statusText: r.status_text, fetchedAt: r.fetched_at, fetchCount: r.fetch_count })),
    errorCount: errors.length,
    errors: errors.slice(0, 20).map((r) => ({ label: label(r), error: r.last_error, at: r.last_error_at })),
    blocked: blockedUntil && blockedUntil > new Date() ? { until: blockedUntil.toISOString(), reason: state.last_error } : null,
    lastBlock: state?.updated_at ? { at: state.updated_at, reason: state.last_error } : null,
    serverTime: new Date().toISOString(),
  }
}
