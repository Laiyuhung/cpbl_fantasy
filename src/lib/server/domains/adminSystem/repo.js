import 'server-only'
import supabaseAdmin from '@/lib/server/supabaseAdmin'

// 季初登錄（season_start_registration）與開季一軍（season_start_major）：資料表操作集中在這裡。
// 新增時資料庫 trigger（trg_auto_apply_reg / trg_auto_apply_major）會自動套用到各聯盟。
const TABLES = { registration: 'season_start_registration', major: 'season_start_major' }

export function listPlayerIds(kind) {
  return supabaseAdmin.from(TABLES[kind]).select('player_id')
}

export function findRegistration(playerId) {
  return supabaseAdmin.from(TABLES.registration).select('id').eq('player_id', playerId).maybeSingle()
}

export function insertPlayer(kind, playerId) {
  return supabaseAdmin.from(TABLES[kind]).insert([{ player_id: playerId }]).select()
}

export function deletePlayer(kind, playerId) {
  return supabaseAdmin.from(TABLES[kind]).delete().eq('player_id', playerId)
}

// ── 以下的函式最後一個參數 db 預設是 supabaseAdmin；測試可以傳假的進來 ──

// 排程健康：cron_health／http_health 兩個 view（migration 20270128）
export function listCronHealth(db = supabaseAdmin) {
  return db.from('cron_health').select('*').order('jobname')
}

// 單一排程最近幾次的執行紀錄（函式 cron_recent_runs，migration 20270161）與 matchup-rollover 的業務結果
export function listCronRuns(jobname, limit, db = supabaseAdmin) {
  return db.rpc('cron_recent_runs', { p_jobname: jobname, p_limit: limit })
}

export function listCronBusinessRuns(jobname, limit, db = supabaseAdmin) {
  return db.from('cron_business_runs').select('id, ran_at, ok, error').eq('jobname', jobname).order('ran_at', { ascending: false }).limit(limit)
}

export function getHttpHealth(db = supabaseAdmin) {
  return db.from('http_health').select('*').maybeSingle()
}

// 舊賽程（2026：schedule_date／league_schedule／league_matchups）整批順延
export function listScheduleDateAfter(week, db = supabaseAdmin) {
  return db.from('schedule_date').select('week_id, week_start, week_end').gt('week_id', week).order('week_id', { ascending: true })
}

export function upsertScheduleDate(rows, db = supabaseAdmin) {
  return db.from('schedule_date').upsert(rows, { onConflict: 'week_id' })
}

export function listLeagueScheduleAfter(week, db = supabaseAdmin) {
  return db.from('league_schedule').select('id, week_number, week_start, week_end').gt('week_number', week)
}

export function upsertLeagueSchedule(rows, db = supabaseAdmin) {
  return db.from('league_schedule').upsert(rows, { onConflict: 'id' })
}

/** dateCols：'start_date, end_date'（目前的欄位）或 'week_start, week_end'（舊欄位） */
export function listLeagueMatchupsAfter(week, dateCols, db = supabaseAdmin) {
  return db.from('league_matchups').select(`id, week_number, ${dateCols}`).gt('week_number', week)
}

export function upsertLeagueMatchups(rows, db = supabaseAdmin) {
  return db.from('league_matchups').upsert(rows, { onConflict: 'id' })
}

// 週次表 schedule_week（2027 起）
const WEEK_TABLE = 'schedule_week'
const WEEK_COLS = 'season, kind, week_id, week_start, week_end, label, matchup_week_id'

export function listScheduleWeeks(season, db = supabaseAdmin) {
  return db.from(WEEK_TABLE).select(WEEK_COLS).eq('season', season).order('week_start', { ascending: true })
}

export function upsertScheduleWeeks(rows, db = supabaseAdmin) {
  return db.from(WEEK_TABLE).upsert(rows, { onConflict: 'season,kind,week_id' })
}

/** 刪掉這個賽季、這個種類裡 week_id 不在 keepIds 的週 */
export function deleteScheduleWeeksExcept(season, kind, keepIds, db = supabaseAdmin) {
  return db.from(WEEK_TABLE).delete().eq('season', season).eq('kind', kind).not('week_id', 'in', `(${keepIds.join(',')})`)
}

/** 該賽季例行賽（一軍、非模擬）的第一天、最後一天與場數：產生週次初稿用 */
export async function seasonRegularRange(season, table, simRemark, db = supabaseAdmin) {
  const base = () => db.from(table).select('date').gte('date', `${season}-01-01`).lte('date', `${season}-12-31`).neq('major_game', false).eq('stage', 'regular_season').or(`remark.is.null,remark.neq.${simRemark}`)
  const [first, last, count] = await Promise.all([
    base().order('date', { ascending: true }).limit(1),
    base().order('date', { ascending: false }).limit(1),
    db.from(table).select('uuid', { count: 'exact', head: true }).gte('date', `${season}-01-01`).lte('date', `${season}-12-31`).neq('major_game', false).eq('stage', 'regular_season').or(`remark.is.null,remark.neq.${simRemark}`),
  ])
  return { first: first.data?.[0]?.date || null, last: last.data?.[0]?.date || null, games: count.count || 0 }
}

/** 賽程落在該賽季的各聯盟週次 */
export function listLeagueScheduleInSeason(season, db = supabaseAdmin) {
  return db.from('league_schedule')
    .select('league_id, week_number, week_type, week_start, week_end, week_label')
    .gte('week_start', `${season}-01-01`).lte('week_start', `${season}-12-31`).limit(20000)
}

export function listLeagueNames(ids, db = supabaseAdmin) {
  return db.from('league_settings').select('league_id, league_name').in('league_id', ids)
}

export function listLeagueStatuses(ids, db = supabaseAdmin) {
  return db.from('league_statuses').select('league_id, status').in('league_id', ids)
}

export function listLeagueMatchupResults(ids, db = supabaseAdmin) {
  return db.from('league_matchups').select('league_id, week_number, winner_manager_id, is_tie').in('league_id', ids).limit(50000)
}

/** 資料庫函式 apply_league_schedule_delay（20270110）：一個聯盟的賽程與對戰順延，在資料庫裡是一個交易 */
export function applyLeagueScheduleDelay(leagueId, consumeWeek, map, db = supabaseAdmin) {
  return db.rpc('apply_league_schedule_delay', { p_league: leagueId, p_consume: consumeWeek, p_map: map })
}
