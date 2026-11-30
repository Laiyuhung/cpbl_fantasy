// 歷史賽季（已結束、已封存的聯盟）共用的伺服器端函式。
//   · 歷史聯盟＝ archived_leagues（見 supabase/migrations/20261201）。封存前（資料表還不存在）退回「已結束的聯盟」，
//     賽季取自聯盟賽程的第一天的年份，這樣封存前後頁面都能用。
//   · 誰能看：該聯盟的成員，或網站管理員（和現有聯盟頁的規則一致）。測試聯盟只有管理員在勾選「顯示測試聯盟」時才看得到。
import { NextResponse } from 'next/server'
import supabaseAdmin from '@/lib/supabaseAdmin'
import { getSessionUserId } from '@/lib/auth'

const isMissingTable = (error) => error && (error.code === '42P01' || error.code === 'PGRST205' || /does not exist|Could not find the table/i.test(error.message || ''))
const PAGE = 1000
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i // 網址上的聯盟 ID 不是這個格式就一律當成「找不到」，不要丟給資料庫

/** 分頁讀完整張查詢（Supabase 預設一次最多 1000 列） */
export async function fetchAll(buildQuery) {
  const rows = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await buildQuery().range(from, from + PAGE - 1)
    if (error) throw error
    rows.push(...(data || []))
    if (!data || data.length < PAGE) break
  }
  return rows
}

async function testLeagueIds() {
  const { data } = await supabaseAdmin.from('test_league').select('league_id')
  return new Set((data || []).map((r) => r.league_id))
}

/** { archived, leagues: Map(league_id → { season, isTest }) } */
export async function loadHistoryLeagues() {
  const [{ data, error }, tests] = await Promise.all([
    supabaseAdmin.from('archived_leagues').select('league_id, season, note'),
    testLeagueIds(),
  ])
  if (!error) {
    return { archived: true, leagues: new Map((data || []).map((r) => [r.league_id, { season: r.season, isTest: r.note === '測試聯盟' || tests.has(r.league_id) }])) }
  }
  if (!isMissingTable(error)) throw error
  // 封存前：已結束的聯盟，賽季取聯盟第一週開始日的年份
  const { data: finished } = await supabaseAdmin.from('league_statuses').select('league_id').eq('status', 'finished')
  const ids = (finished || []).map((r) => r.league_id)
  const sched = ids.length ? await fetchAll(() => supabaseAdmin.from('league_schedule').select('league_id, week_start').in('league_id', ids).order('week_start', { ascending: true }).order('id', { ascending: true })) : []
  const first = new Map()
  for (const s of sched) if (!first.has(s.league_id)) first.set(s.league_id, s.week_start)
  return { archived: false, leagues: new Map(ids.map((id) => [id, { season: Number(String(first.get(id) || '').slice(0, 4)) || null, isTest: tests.has(id) }])) }
}

/** 單一聯盟是否為歷史聯盟，回傳 { season, isTest } 或 null */
export async function getHistoryLeague(leagueId) {
  if (!UUID_RE.test(String(leagueId || ''))) return null
  const { data, error } = await supabaseAdmin.from('archived_leagues').select('league_id, season, note').eq('league_id', leagueId).maybeSingle()
  if (!error) {
    if (!data) return null
    const { data: t } = await supabaseAdmin.from('test_league').select('league_id').eq('league_id', leagueId).maybeSingle()
    return { season: data.season, isTest: data.note === '測試聯盟' || !!t }
  }
  if (!isMissingTable(error)) throw error
  const { leagues } = await loadHistoryLeagues()
  return leagues.get(leagueId) || null
}

/** 同一個盟（series）在各賽季的聯盟：[{ league_id, season }]，由舊到新。系列欄位還沒建立時，就只有它自己。 */
export async function loadSeriesLeagues(leagueId) {
  const { data: self, error } = await supabaseAdmin.from('archived_leagues').select('league_id, season, series_id').eq('league_id', leagueId).maybeSingle()
  if (error) {
    if (!isMissingTable(error) && !/series_id/.test(error.message || '')) throw error
    const info = await getHistoryLeague(leagueId)
    return { seriesId: leagueId, leagues: info ? [{ league_id: leagueId, season: info.season }] : [] }
  }
  if (!self) return { seriesId: null, leagues: [] }
  const { data } = await supabaseAdmin.from('archived_leagues').select('league_id, season').eq('series_id', self.series_id).order('season', { ascending: true })
  return { seriesId: self.series_id, leagues: data || [] }
}

/**
 * 給「歷年排名統整」用：這個盟任何一年的成員，或網站管理員。
 * 其他資訊（戰績、對戰、異動…）仍用 requireHistoryLeague，只開放給當年參加的玩家。
 * 回傳 { userId, isSiteAdmin, seriesId, leagues, joinedSeasons }，或 { errorResponse }。
 */
export async function requireSeriesAccess(leagueId) {
  const userId = await getSessionUserId()
  if (!userId) return { errorResponse: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }) }
  if (!UUID_RE.test(String(leagueId || ''))) return { errorResponse: NextResponse.json({ success: false, error: '找不到這個歷史聯盟' }, { status: 404 }) }
  const { seriesId, leagues } = await loadSeriesLeagues(leagueId)
  if (!leagues.length) return { errorResponse: NextResponse.json({ success: false, error: '找不到這個歷史聯盟' }, { status: 404 }) }
  const [{ data: mine }, { data: adminRow }] = await Promise.all([
    supabaseAdmin.from('league_members').select('league_id').eq('manager_id', userId).in('league_id', leagues.map((l) => l.league_id)),
    supabaseAdmin.from('admin').select('manager_id').eq('manager_id', userId).maybeSingle(),
  ])
  const joined = new Set((mine || []).map((m) => m.league_id))
  if (!joined.size && !adminRow) return { errorResponse: NextResponse.json({ success: false, error: '你沒有參加過這個聯盟' }, { status: 403 }) }
  return { userId, isSiteAdmin: Boolean(adminRow), seriesId, leagues, joinedSeasons: leagues.filter((l) => joined.has(l.league_id)).map((l) => l.season) }
}

/**
 * 給歷史聯盟 API 用：必須已登入、是歷史聯盟、而且是成員或網站管理員。
 * 回傳 { userId, isSiteAdmin, season, isTest }，或 { errorResponse }。
 */
export async function requireHistoryLeague(leagueId) {
  const userId = await getSessionUserId()
  if (!userId) return { errorResponse: NextResponse.json({ success: false, error: '請先登入' }, { status: 401 }) }
  if (!UUID_RE.test(String(leagueId || ''))) return { errorResponse: NextResponse.json({ success: false, error: '找不到這個歷史聯盟' }, { status: 404 }) }
  const [info, { data: member }, { data: adminRow }] = await Promise.all([
    getHistoryLeague(leagueId),
    supabaseAdmin.from('league_members').select('role').eq('league_id', leagueId).eq('manager_id', userId).maybeSingle(),
    supabaseAdmin.from('admin').select('manager_id').eq('manager_id', userId).maybeSingle(),
  ])
  if (!info) return { errorResponse: NextResponse.json({ success: false, error: '找不到這個歷史聯盟' }, { status: 404 }) }
  if (!member && !adminRow) return { errorResponse: NextResponse.json({ success: false, error: '你沒有參加過這個聯盟' }, { status: 403 }) }
  return { userId, isSiteAdmin: Boolean(adminRow), role: member?.role || null, ...info }
}
