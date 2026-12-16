import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { CURRENT_TABLE } from '@/lib/shared/cpblScheduleTables'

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
