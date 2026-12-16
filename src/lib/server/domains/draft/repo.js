import 'server-only'
import supabase from '@/lib/server/supabaseAdmin'
import { getPositionMap } from '@/lib/server/playerPositions'
import { validateDraftTime, loadDraftSchedule } from '@/lib/shared/draftSlots'

// 選秀順序、選秀進行、待選清單的資料表／函式操作。回傳 { data, error }，由 service 決定怎麼處理錯誤。
const PLAYER_COLS = 'name, team, batter_or_pitcher, identity, original_name'

// ── 設定頁用 ──
export const hasPickedPlayer = (leagueId) => supabase.from('draft_picks').select('pick_number').eq('league_id', leagueId).not('player_id', 'is', null).limit(1)
export const listFirstRound = (leagueId) => supabase.from('draft_picks').select('pick_number, manager_id').eq('league_id', leagueId).eq('round_number', 1).order('pick_number', { ascending: true })
export const listNicknames = (leagueId, managerIds) => supabase.from('league_members').select('manager_id, nickname').eq('league_id', leagueId).in('manager_id', managerIds)
export const listPicksWithPlayers = (leagueId) => supabase.from('draft_picks')
  .select('pick_number, round_number, manager_id, player_id, picked_at, player:player_list (player_id, name, team, batter_or_pitcher, identity, original_name)')
  .eq('league_id', leagueId).order('pick_number', { ascending: true })
export const positionMap = (playerIds) => getPositionMap(supabase, playerIds)

// ── 選秀時程（建立聯盟時看的時間線）：全站 Live Draft 聯盟的選秀時間（含重排後的時段），失敗丟出原始錯誤 ──
export const loadSchedule = () => loadDraftSchedule(supabase)

// ── 選秀時間重設 ──
export const findLeagueStatus = (leagueId) => supabase.from('league_statuses').select('status').eq('league_id', leagueId).single()
export const findLiveDraftTime = (leagueId) => supabase.from('league_settings').select('live_draft_time').eq('league_id', leagueId).maybeSingle()
export const latestResetRecord = (leagueId) => supabase.from('league_draft_reset').select('*').eq('league_id', leagueId).order('reset_at', { ascending: false }).limit(1)
export const validateSlot = (isoTime, leagueId) => validateDraftTime(supabase, isoTime, leagueId)
// 只在選秀時間仍是 NULL（還沒被別人設定）時寫入，避免和排程或另一位管理員互相覆蓋
export const setDraftTimeIfUnset = (leagueId, iso) => supabase.from('league_settings').update({ live_draft_time: iso }).eq('league_id', leagueId).is('live_draft_time', null).select('league_id')
export const deleteResetRecords = (leagueId) => supabase.from('league_draft_reset').delete().eq('league_id', leagueId)

// ── 初始化／選人 ──
export const countPicks = (leagueId) => supabase.from('draft_picks').select('*', { count: 'exact', head: true }).eq('league_id', leagueId)
export const findFinalized = (leagueId) => supabase.from('league_finalized_status').select('id').eq('league_id', leagueId).single()
export const listMembersByJoin = (leagueId) => supabase.from('league_members').select('manager_id, nickname').eq('league_id', leagueId).order('joined_at', { ascending: true })
export const findInitSettings = (leagueId) => supabase.from('league_settings').select('roster_positions, live_draft_time, live_draft_pick_time').eq('league_id', leagueId).single()
// 產生蛇形順位、設定狀態與第 1 順位時限：資料庫 draft_init 在同一個交易內完成（#113）
export const draftInitRpc = (leagueId, totalRounds, managerOrder) => supabase.rpc('draft_init', { p_league_id: leagueId, p_total_rounds: totalRounds, p_manager_order: managerOrder })
// 輪到誰、有沒有被選走、外籍上限、寫入這一順位、下一位時限：資料庫 draft_make_pick 同一個交易內完成，與選秀引擎共用鎖
export const draftMakePickRpc = (leagueId, managerId, playerId) => supabase.rpc('draft_make_pick', { p_league_id: leagueId, p_manager_id: managerId, p_player_id: playerId })

// ── 選秀陣容 ──
export const listManagerPicks = (leagueId, managerId) => supabase.from('draft_picks')
  .select('pick_number, player_id, player:player_list(player_id, name, team, batter_or_pitcher, identity, original_name)')
  .eq('league_id', leagueId).eq('manager_id', managerId).not('player_id', 'is', null).order('pick_number', { ascending: true })
export const findRosterSettings = (leagueId) => supabase.from('league_settings').select('roster_positions, foreigner_active_limit').eq('league_id', leagueId).maybeSingle()

// ── 待選清單 ──
export const listQueue = (leagueId, managerId) => supabase.from('draft_queues')
  .select('queue_id, player_id, rank_order, player:player_list(name, team, identity)')
  .eq('league_id', leagueId).eq('manager_id', managerId).order('rank_order', { ascending: true })
export const listTakenPlayerIds = (leagueId) => supabase.from('draft_picks').select('player_id').eq('league_id', leagueId).not('player_id', 'is', null)
export const maxQueueRank = (leagueId, managerId) => supabase.from('draft_queues').select('rank_order').eq('league_id', leagueId).eq('manager_id', managerId).order('rank_order', { ascending: false }).limit(1)
export const insertQueueItem = (row) => supabase.from('draft_queues').insert(row)
export const reorderQueueRpc = (leagueId, managerId, queueIds) => supabase.rpc('reorder_draft_queue', { p_league_id: leagueId, p_manager_id: managerId, p_queue_ids: queueIds })
export const deleteQueueItem = (leagueId, managerId, queueId) => supabase.from('draft_queues').delete().eq('queue_id', queueId).eq('league_id', leagueId).eq('manager_id', managerId)

// ── 選秀狀態 ──
export const findStatus = (leagueId) => supabase.from('league_statuses').select('status').eq('league_id', leagueId).maybeSingle()
export const findStateSettings = (leagueId) => supabase.from('league_settings').select('live_draft_time, live_draft_pick_time, foreigner_active_limit').eq('league_id', leagueId).single()
export const countRemaining = (leagueId) => supabase.from('draft_picks').select('*', { count: 'exact', head: true }).eq('league_id', leagueId).is('player_id', null)
// 選秀的「推進」優先交給資料庫的 draft_tick_league（排程每 10 秒也會跑），讀狀態時順便呼叫並標記「選秀室有人」
export const tickLeague = (leagueId) => supabase.rpc('draft_tick_league', { p_league_id: leagueId, p_engage: true })
export const listTakenPicks = (leagueId) => supabase.from('draft_picks')
  .select(`pick_id, pick_number, round_number, player_id, manager_id, picked_at, player:player_list(${PLAYER_COLS})`)
  .eq('league_id', leagueId).filter('player_id', 'not.is', null).order('pick_number', { ascending: true })
export const listUpcomingPicks = (leagueId) => supabase.from('draft_picks').select('pick_id, pick_number, round_number, manager_id')
  .eq('league_id', leagueId).is('player_id', null).order('pick_number', { ascending: true })
export const findCurrentPick = (leagueId) => supabase.from('draft_picks').select('*').eq('league_id', leagueId).is('player_id', null).order('pick_number', { ascending: true }).limit(1)
export const setPickDeadline = (pickId, iso) => supabase.from('draft_picks').update({ deadline: iso }).eq('pick_id', pickId).is('player_id', null)
export const batterPositions = (playerIds) => supabase.from('v_batter_positions').select('player_id, position_list').in('player_id', playerIds)
export const pitcherPositions = (playerIds) => supabase.from('v_pitcher_positions').select('player_id, position_list').in('player_id', playerIds)
