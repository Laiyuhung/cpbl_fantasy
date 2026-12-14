import { taiwanDateOfMs } from './taiwanDate.js'
// 建立／編輯聯盟時「開始計分日」的可選日期，以及賽程預覽用的週次，都取自 schedule_week（見 supabase/migrations/20261123）。
//   · 可選的開始計分日 = 目標賽季「對戰週（kind = 'matchup'）」的前 4 週的第一天，格式 'YYYY.M.D'（和表單其他日期一致）。
//   · 目標賽季 = 前 4 週裡還有「尚未開始的週」的賽季：測試賽季優先，再來是最早的真正賽季；全部都已開始就用最新的真正賽季。
//   · 測試賽季：supabase/sim/sim_season_generate.sql 會在 schedule_week 寫入 season = 2099、label = 'SIM' 的週次
//     （用 2099 是為了日後 2026 真實週次搬進 schedule_week 時不會撞到主鍵）。測試賽季還在進行時，建立頁用測試日期；
//     一鍵清除（sim_season_cleanup.sql）之後，或測試賽季前 4 週都過了，自然回到真正的賽季（2027.3.27 起）。
//   · 伺服器端（建立、修改設定）用同一份清單檢查，不能只靠前端的下拉選單。
// 賽程預覽仍要讀舊的 schedule_date（2026 賽季與模擬週次），所以預覽用的週次是兩張表合併（測試賽季只取舊表那份，避免重複）。

export const START_OPTION_WEEKS = 4
export const PLAYOFF_START_CANDIDATES = 7 // 季後賽開始日可選：對戰週倒數第 7 週到倒數第 1 週
export const DEFAULT_PLAYOFFS = '4 teams - 2 weeks'
export const TEST_SEASON_LABEL = 'SIM'
// 測試日期已停用：建立／編輯／續開都只用真正的賽季日期（資料庫裡的 SIM 資料不用刪）。
// 要再用測試日期時，把環境變數 ENABLE_SIM_DATES 設成 1（或把這個改成 true）。
const simDatesEnabled = () => process.env.ENABLE_SIM_DATES === '1'
const SIM_WEEK_ID_MIN = 9001 // 舊表 schedule_date 裡模擬週次的編號（9001 起）

const taiwanToday = () => taiwanDateOfMs(Date.now())

/** 'YYYY-MM-DD' → 'YYYY.M.D' */
export const toDotDate = (d) => {
  const [y, m, day] = String(d).slice(0, 10).split('-').map(Number)
  return `${y}.${m}.${day}`
}

/** 'YYYY.M.D' → 'YYYY-MM-DD'；格式或日期不對回 null */
export const fromDotDate = (s) => {
  const m = typeof s === 'string' ? s.match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})$/) : null
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  return new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) === iso ? iso : null
}

/**
 * 建立聯盟時可以選的日期：
 *   { season, isTest, options, default, weekStarts, playoffsStartOptions, playoffsStartDefault }
 *   · options：目標賽季對戰週前 4 週的第一天（'YYYY.M.D'）
 *   · default：第一個還沒到的日期（都過了就用第一個）
 *   · weekStarts：目標賽季「全部」對戰週的第一天（'YYYY-MM-DD'，由早到晚），檢查季後賽放不放得下用
 *   · playoffsStartOptions：季後賽開始日可選 = 對戰週「倒數第 7 週到倒數第 1 週」的第一天（由早到晚）。
 *     選了之後還要通過 checkPlayoffsFit：季後賽之後一定要留 1 週準備週，放不下就不給過。
 *   · playoffsStartDefault：預設的季後賽開始日 = 預設賽制（4 隊 2 週）放得下的最晚一週
 * schedule_week 沒有對戰週時 { season: null, options: [] }。
 */
export async function loadStartScoringOptions(supabase, today = taiwanToday()) {
  const { data, error } = await supabase
    .from('schedule_week')
    .select('season, week_id, week_start, label')
    .eq('kind', 'matchup')
    .order('season', { ascending: true })
    .order('week_id', { ascending: true })
  if (error) throw error
  const bySeason = new Map()
  for (const r of data || []) {
    if (!bySeason.has(r.season)) bySeason.set(r.season, [])
    bySeason.get(r.season).push(r)
  }
  const isTestSeason = (s) => bySeason.get(s).every((w) => w.label === TEST_SEASON_LABEL)
  if (!simDatesEnabled()) for (const s of [...bySeason.keys()]) if (isTestSeason(s)) bySeason.delete(s)
  // 測試賽季排前面（優先），其餘由早到晚
  const seasons = [...bySeason.keys()].sort((a, b) => (Number(isTestSeason(b)) - Number(isTestSeason(a))) || a - b)
  const firstWeeks = (s) => bySeason.get(s).slice(0, START_OPTION_WEEKS)
  const realSeasons = seasons.filter((s) => !isTestSeason(s))
  const season = seasons.find((s) => firstWeeks(s).some((r) => String(r.week_start) > today)) ?? realSeasons[realSeasons.length - 1] ?? seasons[0]
  if (season === undefined) return { season: null, isTest: false, options: [], default: null, weekStarts: [], playoffsStartOptions: [], playoffsStartDefault: null }
  const weeks = bySeason.get(season)
  const first = firstWeeks(season)
  const options = first.map((r) => toDotDate(r.week_start))
  const upcoming = first.find((r) => String(r.week_start) > today)
  const isTest = isTestSeason(season)
  const weekStarts = weeks.map((r) => String(r.week_start).slice(0, 10))
  const playoffsStartOptions = weekStarts.slice(Math.max(0, weekStarts.length - PLAYOFF_START_CANDIDATES)).map(toDotDate)
  const defaultIdx = weekStarts.length - 1 - playoffWeeksOf(DEFAULT_PLAYOFFS)
  const playoffsStartDefault = defaultIdx >= 0 && playoffsStartOptions.includes(toDotDate(weekStarts[defaultIdx])) ? toDotDate(weekStarts[defaultIdx]) : (playoffsStartOptions[0] ?? null)
  return { season, isTest, options, default: upcoming ? toDotDate(upcoming.week_start) : options[0], weekStarts, playoffsStartOptions, playoffsStartDefault }
}

/** 季後賽賽制（'4 teams - 2 weeks'）的週數；沒有季後賽或格式不對回 0。 */
export const playoffWeeksOf = (type) => {
  const m = typeof type === 'string' ? type.match(/(\d+) weeks?$/) : null
  return m ? Number(m[1]) : 0
}

/**
 * 季後賽放不放得下。回傳錯誤訊息，放得下（或沒有季後賽、日期還沒填）回傳 ''。
 *   賽程結構：例行賽 → 補賽準備週（季後賽開始日的前一週）→ 季後賽（W 週）→ 準備週（一定要有 1 週）
 *   weekStarts：這個賽季全部對戰週的第一天（'YYYY-MM-DD'，由早到晚）
 *   季後賽開始日必須剛好是某一週的第一天；從第 p 週開始，需要 p＋W 週都在範圍內，且之後還有 1 週準備週，否則不給過。
 */
export function checkPlayoffsFit({ weekStarts, playoffsType, playoffsStart, startScoringOn }) {
  const W = playoffWeeksOf(playoffsType)
  if (!playoffsType || playoffsType === 'No playoffs' || !W) return ''
  const po = fromDotDate(playoffsStart)
  if (!po || !Array.isArray(weekStarts) || weekStarts.length === 0) return ''
  const N = weekStarts.length
  const p = weekStarts.indexOf(po) // 0 起算
  if (p < 0) return '季後賽開始日必須是某一個對戰週的第一天'
  if (p + W > N - 1) return `季後賽（${W} 週）加上之後的 1 週準備週，超出可使用的週次範圍：這個賽制最晚要從第 ${N - W} 週（${toDotDate(weekStarts[N - 1 - W])}）開始`
  const s = weekStarts.indexOf(fromDotDate(startScoringOn))
  if (s >= 0 && p - 1 <= s) return '季後賽太早：開始計分日到補賽準備週之間，至少要有 1 週例行賽'
  return ''
}

/** 賽程預覽用的週次：舊的 schedule_date（照 week_id 排）＋ schedule_week 的對戰週（照賽季、週次排；測試賽季已在舊表，不重複加）。 */
export async function loadPreviewWeeks(supabase) {
  const [oldRes, newRes] = await Promise.all([
    supabase.from('schedule_date').select('*').order('week_id', { ascending: true }),
    supabase.from('schedule_week').select('week_id, week_start, week_end, label').eq('kind', 'matchup').order('season', { ascending: true }).order('week_id', { ascending: true }),
  ])
  if (oldRes.error) throw oldRes.error
  if (newRes.error) throw newRes.error
  const sim = simDatesEnabled()
  const fresh = (newRes.data || []).filter((r) => r.label !== TEST_SEASON_LABEL).map(({ week_id, week_start, week_end }) => ({ week_id, week_start, week_end }))
  // legacy：舊表的週。舊表的 week_id 23 是「補賽保留週」（預覽排季後賽時要跳過）；schedule_week 的週次編號是單純的順序，第 23 週是一般的一週
  return [...(oldRes.data || []).filter((r) => sim || Number(r.week_id) < SIM_WEEK_ID_MIN).map((r) => ({ ...r, legacy: true })), ...fresh]
}

/**
 * 伺服器端檢查賽季日期：
 *   1. 開始計分日必須在可選清單內（對戰週前 4 週）
 *   2. 季後賽開始日必須在可選清單內（對戰週倒數第 7～倒數第 1 週）
 *   3. 季後賽要晚於開始計分日
 *   4. 季後賽（W 週）＋之後 1 週準備週放得下（checkPlayoffsFit），放不下就不給過
 *   current：修改既有聯盟時傳入目前的 { start_scoring_on, playoffs_start, playoffs }；開始日、季後賽開始日、賽制都沒改動就不檢查（舊聯盟不受影響）。
 * 回傳 { ok: true } 或 { ok: false, status: 400, error }。
 */
export async function validateSeasonDates(supabase, settings, current = null) {
  const start = settings?.scoring?.['Start Scoring On']
  const playoffsStart = settings?.playoffs?.['Playoffs start']
  const playoffsType = settings?.playoffs?.['Playoffs']
  const unchanged = current && current.start_scoring_on === start && current.playoffs_start === playoffsStart && (current.playoffs === undefined || current.playoffs === playoffsType)
  if (unchanged) return { ok: true }
  const info = await loadStartScoringOptions(supabase)
  if ((!current || current.start_scoring_on !== start) && !info.options.includes(start)) {
    return { ok: false, status: 400, error: `開始計分日必須是可選的日期（${info.options.join('、') || '目前沒有可選日期'}）` }
  }
  const hasPlayoffs = playoffsType && playoffsType !== 'No playoffs'
  if (hasPlayoffs && (!current || current.playoffs_start !== playoffsStart) && !info.playoffsStartOptions.includes(playoffsStart)) {
    return { ok: false, status: 400, error: `季後賽開始日必須是可選的日期（${info.playoffsStartOptions.join('、') || '目前沒有可選日期'}）` }
  }
  const order = playoffsOrderError(settings)
  if (order) return { ok: false, status: 400, error: order }
  const fit = checkPlayoffsFit({ weekStarts: info.weekStarts, playoffsType, playoffsStart, startScoringOn: start })
  if (fit) return { ok: false, status: 400, error: fit }
  return { ok: true }
}

/** 季後賽要晚於開始計分日。有季後賽、兩個日期都有填、卻不是這個順序時回傳錯誤訊息，否則回傳 ''。 */
export function playoffsOrderError(settings) {
  const playoffs = settings?.playoffs?.['Playoffs']
  if (!playoffs || playoffs === 'No playoffs') return ''
  const start = fromDotDate(settings?.scoring?.['Start Scoring On'])
  const po = fromDotDate(settings?.playoffs?.['Playoffs start'])
  if (!start || !po) return ''
  return po <= start ? '季後賽開始日必須晚於開始計分日' : ''
}
