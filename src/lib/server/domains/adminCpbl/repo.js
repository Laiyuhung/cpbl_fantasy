import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { CURRENT_TABLE } from '@/lib/shared/cpblScheduleTables'
import { pagedQuery, inChunks } from '@/lib/server/pagedQuery'

// CPBL 資料匯入與數據登錄（adminCpbl）的資料表操作。
//
// 排程引擎（cpblIngest／cpblLiveSync／cpblTransSync／lineupSync／scrapeDoUsage）的函式都接受「注入的 client」，
// 測試時換成記憶體假資料庫（scripts/fake-db.mjs）；正式執行時 service 從這裡拿真正的連線交給它們。
export const engineDb = () => supabase

// 一次最多 1000 列，翻頁讀完。遇到錯誤就停，回傳 { data: 已讀到的列, error }（由 service 決定要不要當成「資料表還沒建立」）。
async function paged(build) {
  const rows = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from)
    if (error) return { data: rows, error }
    rows.push(...(data || []))
    if (!data || data.length < 1000) return { data: rows, error: null }
  }
}

// ── 賽程與 box ──
const SCHEDULE_COLS = 'uuid, date, game_no, time, away, home, stadium, is_postponed, remark, away_team_score, home_team_score, major_game, stage'

/** 全部賽季的比賽（cpbl_schedule）。 */
export const listScheduleGames = () => paged((from) => supabase.from(CURRENT_TABLE).select(SCHEDULE_COLS).order('date', { ascending: true }).order('game_no', { ascending: true }).range(from, from + 999))

/** 已經抓進資料庫的比賽（只算有 fetched_at 的）。 */
export const listStoredBoxes = () => paged((from) => supabase.from('cpbl_game_boxscores').select('season, kind_code, game_no, finished, fetched_at').not('fetched_at', 'is', null).order('season').order('kind_code').order('game_no').range(from, from + 999))

/** 每場 box 的寫入狀況（後台「寫入資料庫」用）。 */
export const listBoxscoreStatus = () => paged((from) => supabase.from('cpbl_game_boxscores')
  .select('season, kind_code, game_no, game_date, finished, status_text, fetched_at, fetch_count, last_error, last_error_at')
  .order('season').order('kind_code').order('game_no').range(from, from + 999))

/** 官網斷路器（box 抓取）的狀態。 */
export const getBoxScrapeState = () => supabase.from('cpbl_scrape_state').select('blocked_until, last_error, updated_at').eq('key', 'box').maybeSingle()

/** 手動解除官網斷路器。 */
export const clearBoxBlock = (nowIso) => supabase.from('cpbl_scrape_state').update({ blocked_until: null, updated_at: nowIso }).eq('key', 'box')

/** 一場已存進資料庫的 box。 */
export const findStoredBox = (season, kindCode, gameNo) => supabase.from('cpbl_game_boxscores')
  .select('data, finished, fetched_at, last_error').eq('season', season).eq('kind_code', kindCode).eq('game_no', gameNo).maybeSingle()

// ── 即時同步設定 ──
export const upsertLiveConfig = (row) => supabase.from('cpbl_live_config').upsert(row)

// ── 已登錄的單場數據（玩家看比賽用）──
export const findScheduleRemark = (uuid) => supabase.from('cpbl_schedule').select('remark').eq('uuid', uuid).maybeSingle()
export const listGameBatting = (uuid) => supabase.from('batting_stats').select('name, team, position, at_bats, runs, hits, rbis, doubles, triples, home_runs, walks, strikeouts, stolen_bases, caught_stealing, errors').eq('game_uuid', uuid)
export const listGamePitching = (uuid) => supabase.from('pitching_stats').select('name, team, position, record, innings_pitched, batters_faced, pitches_thrown, hits_allowed, home_runs_allowed, walks, strikeouts, runs_allowed, earned_runs').eq('game_uuid', uuid)

// ════════════════════════════════════════════════════════════════════
// 後台中職賽程（cpbl_schedule；table 參數一律是 cpblScheduleTables 給的表名）
// ════════════════════════════════════════════════════════════════════
export const findScheduleGame = (table, uuid) => supabase.from(table).select('*').eq('uuid', uuid).maybeSingle()
export const listScheduleGamesByUuid = (table, uuids) => supabase.from(table).select('*').in('uuid', uuids)

/** 與 g 同一場的所有列（原賽事＋補賽）：同場次編號、同隊伍、同一軍／二軍、同階段。 */
export function listScheduleSiblings(table, g) {
  let q = supabase.from(table).select('*').eq('game_no', g.game_no).eq('home', g.home).eq('away', g.away)
  q = g.major_game === false ? q.eq('major_game', false) : q.neq('major_game', false)
  q = g.stage === 'spring_training' ? q.eq('stage', 'spring_training') : q.neq('stage', 'spring_training')
  return q.order('date', { ascending: true })
}

/** 這些日期的賽事（檢查重複用）。 */
export const listScheduleKeysOnDates = (table, dates, cols = 'date, game_no, home, away, major_game, stage, is_postponed') => supabase.from(table).select(cols).in('date', dates)

/** 某年度某軍別某階段已用過的場次編號（分頁讀完）。 */
export const listScheduleGameNos = (table, year, { minor, spring }) => pagedQuery(() => {
  let q = supabase.from(table).select('uuid, game_no').gte('date', `${year}-01-01`).lte('date', `${year}-12-31`)
  q = minor ? q.eq('major_game', false) : q.neq('major_game', false)
  q = spring ? q.eq('stage', 'spring_training') : q.neq('stage', 'spring_training')
  return q.order('uuid', { ascending: true })
})

/** 某年度全部賽事（找還沒補賽的延賽用，分頁讀完）。 */
export const listScheduleYear = (table, year) => pagedQuery(() => supabase.from(table).select('uuid, date, game_no, home, away, stadium, major_game, stage, is_postponed')
  .gte('date', `${year}-01-01`).lte('date', `${year}-12-31`).order('uuid', { ascending: true }))

export const listScheduleRange = (table, from, to) => supabase.from(table).select('*').gte('date', from).lte('date', to).order('date', { ascending: true }).order('time', { ascending: true })
export const insertScheduleGames = (table, rows) => supabase.from(table).insert(rows).select('uuid')
export const insertScheduleGame = (table, row) => supabase.from(table).insert([row]).select().single()
export const updateScheduleGame = (table, uuid, patch) => supabase.from(table).update(patch).eq('uuid', uuid).select().single()
export const updateScheduleGameNoReturn = (table, uuid, patch) => supabase.from(table).update(patch).eq('uuid', uuid)
export const deleteScheduleGame = (table, uuid) => supabase.from(table).delete().eq('uuid', uuid)
export const deleteScheduleGames = (table, uuids) => supabase.from(table).delete().in('uuid', uuids)
/** 只改比分（cpbl-schedule/score），回傳更新後的列（陣列）。 */
export const updateScheduleScore = (uuid, updates) => supabase.from('cpbl_schedule').update(updates).eq('uuid', uuid).select()

/** 這些比賽有沒有登錄紀錄（唯讀視圖 stats_entry_log）。 */
export const findEntryLog = (uuid) => supabase.from('stats_entry_log').select('game_uuid').eq('game_uuid', uuid).limit(1)
export const listEntryLogGameUuids = (uuids) => supabase.from('stats_entry_log').select('game_uuid').in('game_uuid', uuids)

// ════════════════════════════════════════════════════════════════════
// 升降登錄（real_life_transactions）
// ════════════════════════════════════════════════════════════════════
export const listRealTransactionsOn = (date) => supabase.from('real_life_transactions')
  .select('id, player_id, transaction_date, transaction_type, notes, created_at').eq('transaction_date', date).order('created_at', { ascending: false })
export const listPlayerNameTeam = (ids) => supabase.from('player_list').select('player_id, name, team').in('player_id', ids)
export const listRealPlayerStatus = (ids) => supabase.from('real_life_player_status').select('player_id, status, updated_at').in('player_id', ids)
/** 依名字＋球隊找球員編號（最多一筆）。 */
export const findPlayerIdByNameTeam = (name, team) => supabase.from('player_list').select('player_id').eq('name', name).eq('team', team).limit(1)
/** 只依名字找球員編號（最多一筆）。 */
export const findPlayerIdByName = (name) => supabase.from('player_list').select('player_id').eq('name', name).limit(1)
/** 刪除當天舊資料＋寫入新資料（同一個交易，#217）。 */
export const replaceRealTransactions = (dates, rows, replace) => supabase.rpc('replace_real_life_transactions', { p_dates: dates, p_rows: rows, p_replace: replace })

// ════════════════════════════════════════════════════════════════════
// 球員管理（player_list）與轉隊
// ════════════════════════════════════════════════════════════════════
const PLAYER_SORTS = {
  add_date: [['add_date', false]], add_date_asc: [['add_date', true]], name: [['name', true]], name_desc: [['name', false]],
  team: [['team', true], ['name', true]],
}
/** 後台球員清單。search 已經過 sanitizeSearch。最多 1000 位（Supabase 單次上限）。 */
export function listPlayers({ search, team, type, identity, available, sortBy }) {
  let q = supabase.from('player_list').select('*').limit(1000)
  if (search) q = q.or(`name.ilike.%${search}%,original_name.ilike.%${search}%,english_last_name.ilike.%${search}%`)
  if (team) q = q.eq('team', team)
  if (type) q = q.eq('batter_or_pitcher', type)
  if (identity) q = q.eq('identity', identity)
  if (available) q = q.eq('available', available === 'true')
  for (const [col, ascending] of (Object.hasOwn(PLAYER_SORTS, sortBy) ? PLAYER_SORTS[sortBy] : PLAYER_SORTS.add_date)) q = q.order(col, { ascending })
  return q
}
/** 還沒生效的轉隊（生效日在 today 之後）。 */
export const listFutureTransfers = (today) => supabase.from('player_team_history').select('player_id, team, start_date').gt('start_date', today).order('start_date', { ascending: true })
export const insertPlayer = (row) => supabase.from('player_list').insert([row]).select()
export const findPlayer = (playerId, cols = '*') => supabase.from('player_list').select(cols).eq('player_id', playerId).maybeSingle()
export const updatePlayer = (playerId, patch) => supabase.from('player_list').update(patch).eq('player_id', playerId).select()
export const playerDeleteImpact = (playerId) => supabase.rpc('player_delete_impact', { p_player_id: playerId })
export const deletePlayerCascade = (playerId) => supabase.rpc('delete_player_cascade', { p_player_id: playerId })

// 新球員在已開打的聯盟自動進 Waiver
export const listActiveLeagueStatuses = () => supabase.from('league_statuses').select('league_id, status').not('status', 'in', '("pre-draft","drafting now")')
export const listWaiverUnfreeze = (leagueIds) => supabase.from('league_settings').select('league_id, waiver_players_unfreeze_time').in('league_id', leagueIds)
export const upsertWaiverOwnership = (rows) => supabase.from('league_player_ownership').upsert(rows, { onConflict: 'league_id,player_id', ignoreDuplicates: true })

export const listPlayerTeamHistory = (playerId) => supabase.from('player_team_history').select('id, team, start_date, end_date, note').eq('player_id', playerId).order('start_date', { ascending: true })
export const applyDuePlayerTransfers = () => supabase.rpc('apply_due_player_transfers')
export const releasePlayer = (playerId, effective, note) => supabase.rpc('release_player', { p_player_id: playerId, p_effective: effective, p_note: note })
export const recordPlayerTransfer = (playerId, team, effective, note) => supabase.rpc('record_player_transfer', { p_player_id: playerId, p_new_team: team, p_effective: effective, p_note: note })
export const setPlayerInitialTeam = (playerId, team) => supabase.rpc('set_player_initial_team', { p_player_id: playerId, p_team: team })
export const cancelPlayerTransfer = (playerId) => supabase.rpc('cancel_player_transfer', { p_player_id: playerId })

// ════════════════════════════════════════════════════════════════════
// 先發打序／先發投手
// ════════════════════════════════════════════════════════════════════
export const listStartingLineup = (date, cols) => supabase.from('starting_lineup').select(cols).eq('date', date).order('team').order('batting_no', { ascending: true })
export const listTeamLineupRows = (date, team, cols) => supabase.from('starting_lineup').select(cols).eq('date', date).eq('team', team)
export const deleteLineupRows = (ids) => supabase.from('starting_lineup').delete().in('id', ids)
export const replaceStartingLineup = (args) => supabase.rpc('replace_starting_lineup', args)
export const listStartingPitchers = (date) => supabase.from('starting_pitcher').select('id, date, team, player_id, created_at, player:player_id(player_id, name, team)').eq('date', date).order('team')
/** #264：刪除與插入在同一個資料庫交易。 */
export const replaceStartingPitchers = (date, rows) => supabase.rpc('replace_starting_pitchers', { p_date: date, p_rows: rows })
export const deleteStartingPitcher = (date, team) => supabase.from('starting_pitcher').delete().eq('date', date).eq('team', team)

// ════════════════════════════════════════════════════════════════════
// 數據登錄
// ════════════════════════════════════════════════════════════════════
export const listScheduleUuidsOn = (date) => supabase.from('cpbl_schedule').select('uuid').eq('date', date)
export const listEntryLogs = (uuids) => supabase.from('stats_entry_log').select('*').in('game_uuid', uuids)
/** table 由 service 限定在白名單內（batting_stats／pitching_stats 與 2025 封存表）。 */
export const findTeamStatsRow = (table, gameUuid, team) => supabase.from(table).select('id').eq('game_uuid', gameUuid).eq('team', team).limit(1)
export const insertStats = (table, records) => supabase.from(table).insert(records)
export const listStatsOn = (table, date, isMajor) => supabase.from(table).select('*').eq('game_date', date).eq('is_major', isMajor)
export const listPlayerTeams = (ids) => inChunks(ids, (chunk) => supabase.from('player_list').select('player_id, team').in('player_id', chunk))
export const findScheduleForImport = (uuid) => supabase.from('cpbl_schedule').select('uuid, date, game_no, stage, major_game, away, home, is_postponed').eq('uuid', uuid).maybeSingle()
export const findStoredBoxData = (season, kindCode, gameNo) => supabase.from('cpbl_game_boxscores').select('data, finished, fetched_at').eq('season', season).eq('kind_code', kindCode).eq('game_no', gameNo).maybeSingle()

// 對戰比分結算＋排名刷新（run_matchup_refresh；舊資料庫退回 update_matchup_scores）
export const runMatchupRefresh = () => supabase.rpc('run_matchup_refresh')
export const runUpdateMatchupScores = () => supabase.rpc('update_matchup_scores')
